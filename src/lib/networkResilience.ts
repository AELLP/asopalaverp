/**
 * ==============================================================================
 * ASOPALAV ERP — NETWORK RESILIENCE, TIMEOUTS & SLOW-INTERNET PROTECTION
 * ==============================================================================
 * Centralizes:
 * - Real network/timeout error detection (beyond unreliable navigator.onLine)
 * - Slow-connection detection via Network Information API
 * - Bounded AbortController timeouts + jittered exponential backoff retries
 * - Resilient fetch wrapper for Supabase & Cloudflare R2
 * ==============================================================================
 */

export const NETWORK_STATUS_EVENT = 'asopalav:network-status';

interface NetworkConnectionInfo {
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
  saveData?: boolean;
  downlink?: number;
  rtt?: number;
}

const getNavigatorConnection = (): NetworkConnectionInfo | null => {
  if (typeof navigator === 'undefined') return null;
  return (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection || null;
};

/**
 * Returns true if the browser reports a slow or data-saver connection
 * (2G/3G, Save-Data enabled, downlink < 1.5 Mbps, or RTT > 500ms).
 */
export function isSlowConnection(): boolean {
  const conn = getNavigatorConnection();
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.5) {
    return true;
  }
  if (typeof conn.rtt === 'number' && conn.rtt > 500) {
    return true;
  }
  return false;
}

/**
 * Computes an adaptive timeout so normal connections fail fast while
 * slow-2G/3G links get extra breathing room before timing out.
 */
export function getAdaptiveTimeoutMs(baseMs = 18000): number {
  return isSlowConnection() ? Math.round(baseMs * 1.65) : baseMs;
}

/**
 * Detects whether an error or PostgREST response represents a network,
 * DNS, TLS, timeout, or transient gateway failure rather than a business/validation error.
 */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;

  const anyErr = err as any;
  const status = Number(anyErr?.status || anyErr?.statusCode || 0);
  if ([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(status)) {
    return true;
  }

  const name = String(anyErr?.name || '').toLowerCase();
  if (name === 'aborterror' || name === 'timeouterror') {
    return true;
  }

  const msg = String(
    typeof err === 'string'
      ? err
      : anyErr?.message || anyErr?.error_description || anyErr?.details || ''
  ).toLowerCase();

  // Never misclassify explicit business/DB integrity rejections as network errors
  if (
    msg.includes('insufficient') ||
    msg.includes('duplicate key') ||
    msg.includes('already exists') ||
    msg.includes('locked') ||
    msg.includes('positive number') ||
    msg.includes('deactivated') ||
    msg.includes('permission') ||
    msg.includes('row-level security') ||
    msg.includes('violates check constraint')
  ) {
    return false;
  }

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('network request failed') ||
    msg.includes('network timeout') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_connection') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('econnrefused') ||
    msg.includes('socket hang up') ||
    msg.includes('aborted') ||
    msg.includes('gateway') ||
    msg.includes('service unavailable')
  );
}

export function emitNetworkHealth(reachable: boolean, reason?: string) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(NETWORK_STATUS_EVENT, {
        detail: { reachable, reason, timestamp: Date.now() },
      })
    );
  } catch {
    // Ignore dispatch errors
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mergeAbortSignals(userSignal?: AbortSignal | null, timeoutMs?: number): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onUserAbort = () => {
    controller.abort(userSignal?.reason);
  };

  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort(userSignal.reason);
    } else {
      userSignal.addEventListener('abort', onUserAbort, { once: true });
    }
  }

  if (timeoutMs && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (userSignal) userSignal.removeEventListener('abort', onUserAbort);
    },
  };
}

export interface ResilientFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryable?: boolean;
  baseDelayMs?: number;
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

/**
 * Executes `fetch` with a bounded timeout and optional jittered exponential backoff
 * for safe/idempotent requests.
 */
export async function fetchWithTimeoutAndRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: ResilientFetchOptions = {}
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isSafeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const canRetry = options.retryable ?? isSafeMethod;
  const maxRetries = canRetry ? (options.maxRetries ?? 2) : 0;
  const timeoutMs = options.timeoutMs ?? getAdaptiveTimeoutMs(20000);
  const baseDelayMs = options.baseDelayMs ?? 600;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      emitNetworkHealth(false, 'Browser offline');
      throw new TypeError('Network offline');
    }

    const { signal, cleanup, didTimeout } = mergeAbortSignals(init.signal, timeoutMs);

    try {
      const response = await fetch(input, { ...init, signal });
      cleanup();

      if (RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
        await sleep(delay);
        continue;
      }

      if (response.ok || response.status < 500) {
        emitNetworkHealth(true);
      } else {
        emitNetworkHealth(false, `HTTP ${response.status}`);
      }

      return response;
    } catch (err) {
      cleanup();

      if (init.signal?.aborted) {
        throw err;
      }

      const normalizedErr = didTimeout()
        ? new Error(`Network Timeout after ${Math.round(timeoutMs / 1000)}s`)
        : err;

      lastError = normalizedErr;

      if (isNetworkError(normalizedErr)) {
        emitNetworkHealth(false, (normalizedErr as Error)?.message || 'Network failure');
      }

      if (attempt < maxRetries && isNetworkError(normalizedErr)) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
        await sleep(delay);
        continue;
      }

      throw normalizedErr;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Network request failed');
}

/**
 * Custom `fetch` implementation passed to `createClient(..., { global: { fetch } })`
 * so every Supabase REST, Auth, Storage, and RPC call has bounded timeouts and
 * automatic retries on safe read queries.
 */
export function createResilientSupabaseFetch(): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD';
    return fetchWithTimeoutAndRetry(input, init, {
      timeoutMs: getAdaptiveTimeoutMs(isRead ? 18000 : 25000),
      maxRetries: isRead ? 2 : 0,
      retryable: isRead,
      baseDelayMs: 650,
    });
  };
}

/**
 * Races an arbitrary Promise against a timeout, returning a clear Network Timeout error.
 */
export async function withNetworkTimeout<T>(
  promise: Promise<T>,
  timeoutMs = getAdaptiveTimeoutMs(12000),
  label = 'Request'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          emitNetworkHealth(false, `${label} timed out`);
          reject(new Error(`Network Timeout: ${label} took longer than ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const unavailableRpcMemory = new Map<string, number>();
const RPC_SKIP_TTL_MS = 15 * 60 * 1000;

/**
 * Returns true if an optional optimization/fallback RPC error indicates missing
 * PostgreSQL function/extension/schema rather than a business or network failure.
 */
export function isSchemaMissingRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; status?: number; details?: string; hint?: string };
  const code = String(e.code || '').toUpperCase();
  const text = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`.toLowerCase();
  if (e.status === 404 || code === 'PGRST202' || code === 'PGRST205' || code === '42703' || code === '42883') {
    return true;
  }
  return (
    text.includes('could not find the function') ||
    text.includes('could not find the table') ||
    text.includes('function crypt(') ||
    (text.includes('column ') && text.includes('does not exist')) ||
    (text.includes('function ') && text.includes('does not exist'))
  );
}

/**
 * Checks whether an optional RPC was already detected as unavailable in this session
 * so switching tabs does not spam DevTools with repeated 400/404 requests.
 */
export function isRpcMarkedUnavailable(rpcName: string): boolean {
  const now = Date.now();
  const memExp = unavailableRpcMemory.get(rpcName);
  if (memExp && memExp > now) return true;
  try {
    const raw = sessionStorage.getItem(`asopalav_rpc_skip_${rpcName}`);
    if (raw) {
      const exp = Number(raw);
      if (Number.isFinite(exp) && exp > now) {
        unavailableRpcMemory.set(rpcName, exp);
        return true;
      }
      sessionStorage.removeItem(`asopalav_rpc_skip_${rpcName}`);
    }
  } catch {}
  return false;
}

export function markRpcUnavailable(rpcName: string): void {
  const exp = Date.now() + RPC_SKIP_TTL_MS;
  unavailableRpcMemory.set(rpcName, exp);
  try {
    sessionStorage.setItem(`asopalav_rpc_skip_${rpcName}`, String(exp));
  } catch {}
}
