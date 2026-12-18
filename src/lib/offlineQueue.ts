import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { useNotificationStore } from '@/store/notificationStore';
import { useAuthStore } from '@/store/authStore';
import { showToast } from '@/components/ui/ToastContainer';
import { isNetworkError, NETWORK_STATUS_EVENT } from '@/lib/networkResilience';

export type MutationType =
  | 'create_voucher'
  | 'rpc_voucher'
  | 'voucher_splits'
  | 'disburse_advance'
  | 'rpc_advance'
  | 'settle_advance'
  | 'float_topup'
  | 'cash_closing'
  | 'void_voucher'
  | 'update_voucher'
  | 'delete_voucher'
  | 'flag_salary_deduction'
  | 'waive_advance'
  | 'delete_advance'
  | 'wallet_upsert'
  | 'wallet_ledger';

export interface OfflineMutation {
  id: string;
  type: MutationType;
  table: string;
  action: 'insert' | 'upsert' | 'update' | 'delete' | 'rpc';
  payload: any;
  rpcName?: string;
  matchField?: string;
  matchValue?: any;
  timestamp: string;
  retryCount: number;
  nextRetryAt?: number;
  status?: 'pending' | 'failed_permanent';
  lastError?: string;
  description: string;
}

interface OfflineQueueState {
  mutations: OfflineMutation[];
  isOnline: boolean;
  networkDegraded: boolean;
  lastNetworkError: string | null;
  isSyncing: boolean;
  lastSyncTime: string | null;
  lastSyncStatus: 'idle' | 'success' | 'partial' | 'error';
  enqueueMutation: (mutation: {
    type: MutationType;
    table: string;
    action: 'insert' | 'upsert' | 'update' | 'delete' | 'rpc';
    payload: any;
    rpcName?: string;
    matchField?: string;
    matchValue?: any;
    description: string;
  }) => string;
  removeMutation: (id: string) => void;
  clearQueue: () => void;
  retryFailedMutations: () => Promise<{ succeeded: number; failed: number }>;
  processSyncQueue: (force?: boolean) => Promise<{ succeeded: number; failed: number }>;
  setOnlineStatus: (isOnline: boolean) => void;
  setNetworkDegraded: (degraded: boolean, reason?: string | null) => void;
}

const STORAGE_KEY = 'asopalav_offline_mutations';
const MAX_RETRIES = 12;

const loadPersistedMutations = (): OfflineMutation[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('Failed to load offline mutations from localStorage:', e);
    return [];
  }
};

const savePersistedMutations = (mutations: OfflineMutation[]) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mutations));
  } catch (e) {
    console.warn('Failed to save offline mutations to localStorage:', e);
  }
};

let scheduledRetryTimer: ReturnType<typeof setTimeout> | null = null;

function isDuplicateKeyError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '23505' || msg.includes('duplicate key') || msg.includes('already exists');
}

export const useOfflineQueue = create<OfflineQueueState>((set, get) => ({
  mutations: loadPersistedMutations(),
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  networkDegraded: false,
  lastNetworkError: null,
  isSyncing: false,
  lastSyncTime: null,
  lastSyncStatus: 'idle',

  setOnlineStatus: (isOnline: boolean) => {
    set({ isOnline, ...(isOnline ? {} : { networkDegraded: true }) });
    if (isOnline && get().mutations.some((m) => m.status !== 'failed_permanent') && !get().isSyncing) {
      get().processSyncQueue(true);
    }
  },

  setNetworkDegraded: (degraded: boolean, reason?: string | null) => {
    const prev = get().networkDegraded;
    set({
      networkDegraded: degraded,
      lastNetworkError: degraded ? (reason || get().lastNetworkError || 'Unstable connection') : null,
    });
    // When network recovers from degraded -> healthy, trigger pending queue replay
    if (prev && !degraded && get().isOnline && get().mutations.some((m) => m.status !== 'failed_permanent') && !get().isSyncing) {
      setTimeout(() => {
        get().processSyncQueue(true);
      }, 800);
    }
  },

  enqueueMutation: (mutationData) => {
    const newMutation: OfflineMutation = {
      ...mutationData,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      retryCount: 0,
      status: 'pending',
    };

    const updated = [...get().mutations, newMutation];
    set({ mutations: updated });
    savePersistedMutations(updated);

    // Only attempt immediate background sync when online and not currently degraded;
    // otherwise schedule a gentle backoff so slow internet isn't hammered immediately.
    if (get().isOnline && !get().isSyncing) {
      const delayMs = get().networkDegraded ? 8000 : 1200;
      if (scheduledRetryTimer) clearTimeout(scheduledRetryTimer);
      scheduledRetryTimer = setTimeout(() => {
        scheduledRetryTimer = null;
        get().processSyncQueue();
      }, delayMs);
    }

    return newMutation.id;
  },

  removeMutation: (id: string) => {
    const updated = get().mutations.filter((m) => m.id !== id);
    set({ mutations: updated });
    savePersistedMutations(updated);
  },

  clearQueue: () => {
    set({ mutations: [] });
    savePersistedMutations([]);
  },

  retryFailedMutations: async () => {
    const resetList = get().mutations.map((m) => ({
      ...m,
      status: 'pending' as const,
      retryCount: 0,
      nextRetryAt: 0,
    }));
    set({ mutations: resetList });
    savePersistedMutations(resetList);
    return get().processSyncQueue(true);
  },

  processSyncQueue: async (force = false) => {
    const { mutations, isSyncing, isOnline } = get();
    const pendingMutations = mutations.filter((m) => m.status !== 'failed_permanent');
    if (isSyncing || pendingMutations.length === 0 || !isOnline) {
      return { succeeded: 0, failed: 0 };
    }

    set({ isSyncing: true, lastSyncStatus: 'idle' });

    // C-2 Security: Validate session is still active before replaying mutations.
    let currentUserId: string | null = null;
    try {
      const authUser = useAuthStore.getState().user;
      currentUserId = authUser?.id ?? null;
    } catch {}

    // High-risk mutation types that MUST have a verified active session to replay
    const ROLE_GATED_TYPES: Set<string> = new Set([
      'create_voucher',
      'rpc_voucher',
      'disburse_advance',
      'rpc_advance',
      'float_topup',
      'cash_closing',
      'void_voucher',
      'delete_voucher',
      'waive_advance',
      'wallet_upsert',
    ]);

    const now = Date.now();
    let succeeded = 0;
    let failed = 0;
    let hitNetworkFailure = false;
    const remainingMutations: OfflineMutation[] = [];

    for (let i = 0; i < mutations.length; i++) {
      const mutation = mutations[i];

      // Preserve permanently failed items until the user manually retries or clears them
      if (mutation.status === 'failed_permanent') {
        remainingMutations.push(mutation);
        continue;
      }

      // If a previous mutation hit a network error during this pass, stop hammering the network
      if (hitNetworkFailure) {
        remainingMutations.push(mutation);
        continue;
      }

      // Respect exponential backoff unless forced (e.g., manual Sync Now / online reconnect)
      if (!force && mutation.nextRetryAt && mutation.nextRetryAt > now) {
        remainingMutations.push(mutation);
        continue;
      }

      try {
        // C-2: Block high-risk mutations if no active authenticated session
        if (ROLE_GATED_TYPES.has(mutation.type) && !currentUserId) {
          console.warn(`[OfflineQueue] Blocking replay of '${mutation.type}' — no active session. Will retry after login.`);
          remainingMutations.push(mutation);
          failed++;
          continue;
        }

        if (mutation.action === 'rpc' && mutation.rpcName) {
          const { error } = await supabase.rpc(mutation.rpcName, mutation.payload);
          if (error) {
            // Idempotency guard: if a slow RPC actually succeeded on the server before timing out,
            // a duplicate key error on replay means the record is already safely persisted!
            if (isDuplicateKeyError(error)) {
              console.info(`[OfflineQueue] RPC '${mutation.rpcName}' already applied on server (duplicate key). Marking synced.`);
            } else {
              throw error;
            }
          }
        } else {
          const query: any = (supabase as any).from(mutation.table);

          if (mutation.action === 'insert') {
            const { error } = await query.insert(
              Array.isArray(mutation.payload) ? mutation.payload : [mutation.payload]
            );
            if (error) {
              if (isDuplicateKeyError(error)) {
                console.info(`[OfflineQueue] Insert on '${mutation.table}' already exists. Marking synced.`);
              } else {
                throw error;
              }
            }
          } else if (mutation.action === 'upsert') {
            const { error } = await query.upsert(
              Array.isArray(mutation.payload) ? mutation.payload : [mutation.payload]
            );
            if (error) throw error;
          } else if (mutation.action === 'update') {
            if (!mutation.matchField || mutation.matchValue === undefined) {
              throw new Error('Update mutation missing matchField/matchValue');
            }
            const { error } = await query
              .update(mutation.payload)
              .eq(mutation.matchField, mutation.matchValue);
            if (error) throw error;
          } else if (mutation.action === 'delete') {
            if (!mutation.matchField || mutation.matchValue === undefined) {
              throw new Error('Delete mutation missing matchField/matchValue');
            }
            const { error } = await query.delete().eq(mutation.matchField, mutation.matchValue);
            if (error) throw error;
          }
        }

        succeeded++;
      } catch (err: any) {
        console.error(`Failed to replay mutation ${mutation.id} (${mutation.description}):`, err);
        failed++;

        const networkFailure = isNetworkError(err);
        if (networkFailure) {
          hitNetworkFailure = true;
        }

        const nextCount = mutation.retryCount + 1;
        // Backoff: 5s, 10s, 20s, 40s ... capped at 5 minutes
        const backoffMs = Math.min(5000 * Math.pow(2, mutation.retryCount), 5 * 60 * 1000);

        if (nextCount < MAX_RETRIES && (networkFailure || nextCount < 3)) {
          remainingMutations.push({
            ...mutation,
            retryCount: nextCount,
            nextRetryAt: Date.now() + backoffMs,
            status: 'pending',
            lastError: err?.message || 'Database sync error',
          });
        } else {
          // NEVER silently discard financial mutations — flag for manual review/retry
          remainingMutations.push({
            ...mutation,
            retryCount: nextCount,
            status: 'failed_permanent',
            lastError: err?.message || 'Sync failed after maximum retries',
          });
          showToast({
            type: 'error',
            title: 'Sync Needs Attention',
            message: `Could not sync "${mutation.description}": ${err?.message || 'Server rejected entry'}. Kept safely in local queue.`,
          });
        }
      }
    }

    const newSyncStatus =
      failed === 0 ? 'success' : succeeded > 0 ? 'partial' : 'error';

    set({
      mutations: remainingMutations,
      isSyncing: false,
      networkDegraded: hitNetworkFailure ? true : succeeded > 0 ? false : get().networkDegraded,
      lastSyncTime: new Date().toISOString(),
      lastSyncStatus: newSyncStatus,
    });
    savePersistedMutations(remainingMutations);

    // Schedule next automatic retry if pending items remain and we're online
    const stillPending = remainingMutations.filter((m) => m.status !== 'failed_permanent');
    if (stillPending.length > 0 && get().isOnline) {
      const earliestRetry = stillPending.reduce(
        (min, m) => Math.min(min, m.nextRetryAt || Date.now() + 10000),
        Date.now() + 60000
      );
      const waitMs = Math.max(4000, earliestRetry - Date.now());
      if (scheduledRetryTimer) clearTimeout(scheduledRetryTimer);
      scheduledRetryTimer = setTimeout(() => {
        scheduledRetryTimer = null;
        get().processSyncQueue();
      }, waitMs);
    }

    if (succeeded > 0) {
      useNotificationStore.getState().addNotification({
        title: 'Offline Sync Complete',
        message: `Successfully synchronized ${succeeded} counter transaction(s) to cloud database.${
          failed > 0 ? ` (${failed} pending retry)` : ''
        }`,
        type: 'system',
        target_roles: ['Super_Admin', 'Store_Manager', 'Cashier'],
      });
      window.dispatchEvent(new CustomEvent('asopalav:wallet-updated'));
      window.dispatchEvent(new CustomEvent('asopalav:vouchers-updated'));
      window.dispatchEvent(new CustomEvent('asopalav:advances-updated'));

      showToast({
        type: 'success',
        title: 'Sync Complete',
        message: `Saved ${succeeded} offline transaction(s) to cloud.`,
      });
    }

    return { succeeded, failed };
  },
}));

// Setup automatic online/offline & network-health listeners
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    useOfflineQueue.getState().setOnlineStatus(true);
    useOfflineQueue.getState().setNetworkDegraded(false);
    showToast({
      type: 'success',
      title: 'Connected to Internet',
      message: 'Internet connection is back. Live cloud sync active.',
    });
  });
  window.addEventListener('offline', () => {
    useOfflineQueue.getState().setOnlineStatus(false);
    showToast({
      type: 'warning',
      title: 'No Internet Connection',
      message: 'Working in offline mode. Changes will sync when back online.',
    });
  });
  window.addEventListener(NETWORK_STATUS_EVENT, ((e: CustomEvent) => {
    const reachable = Boolean(e.detail?.reachable);
    useOfflineQueue.getState().setNetworkDegraded(!reachable, e.detail?.reason || null);
  }) as EventListener);
}
