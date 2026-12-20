import bcrypt from 'bcryptjs';

export interface AuthLoginPayload {
  username: string;
  password: string;
}

function getServerSupabaseEnv(env: Record<string, string | undefined>) {
  return {
    url: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    key: (
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim(),
  };
}

/**
 * Server-side bcrypt credential verification fallback for `$2b$` hashes when
 * Postgres pgcrypto `verify_user_credentials` rejects `$2b$` salts.
 * Strips password_hash and lock_pin_hash before returning to the browser.
 */
export async function processAuthLogin(
  body: AuthLoginPayload,
  env: Record<string, string | undefined> = process.env
): Promise<{ status: number; json: Record<string, any> }> {
  const cleanUser = String(body?.username || '').trim().toLowerCase();
  const cleanPass = String(body?.password || '').trim();

  if (!cleanUser || !cleanPass || !/^[a-zA-Z0-9_.@-]{1,100}$/.test(cleanUser)) {
    return { status: 400, json: { success: false, message: 'Invalid username or password.' } };
  }

  const { url, key } = getServerSupabaseEnv(env);
  if (!url || !key) {
    return { status: 500, json: { success: false, message: 'Server Supabase configuration missing.' } };
  }

  const filter = `or=(username.ilike.${encodeURIComponent(cleanUser)},email.ilike.${encodeURIComponent(cleanUser)})`;
  const select = 'id,username,first_name,last_name,email,avatar_url,role_code,assigned_branches,avatar_initials,theme_preference,is_active,password_hash';
  let res: Response | null = null;
  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(`${url}/rest/v1/app_users?${filter}&select=${select}&limit=5`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok || res.status < 500) break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
  }
  if (!res) {
    throw lastErr || new Error('Could not reach authentication database');
  }

  if (!res.ok) {
    return { status: res.status, json: { success: false, message: 'Authentication server error.' } };
  }

  const users = (await res.json()) as any[];
  const matched = Array.isArray(users)
    ? users.find(
        (u) =>
          String(u?.username || '').toLowerCase() === cleanUser ||
          String(u?.email || '').toLowerCase() === cleanUser
      ) || users[0]
    : null;

  const DUMMY_HASH = '$2a$10$abcdefghijklmnopqrstuvwxyz1234567890abcdefghijklmnopqr';
  if (!matched) {
    try { bcrypt.compareSync(cleanPass, DUMMY_HASH); } catch {}
    return { status: 200, json: { success: false, message: 'Invalid username or password.' } };
  }

  if (matched.is_active === false) {
    return {
      status: 200,
      json: { success: false, message: 'Account is deactivated. Contact Store Administrator.' },
    };
  }

  let isValid = false;
  const storedHash = String(matched.password_hash || '');
  if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
    try {
      isValid = bcrypt.compareSync(cleanPass, storedHash);
    } catch {
      isValid = false;
    }
  }

  if (!isValid) {
    return { status: 200, json: { success: false, message: 'Invalid username or password.' } };
  }

  return {
    status: 200,
    json: {
      success: true,
      user: {
        id: matched.id,
        username: matched.username,
        first_name: matched.first_name,
        last_name: matched.last_name,
        email: matched.email,
        avatar_url: matched.avatar_url,
        avatar_initials: matched.avatar_initials,
        role_code: matched.role_code === 'Showroom_Cashier' ? 'Cashier' : matched.role_code,
        assigned_branches: matched.assigned_branches,
        theme_preference: matched.theme_preference,
        is_active: matched.is_active,
      },
    },
  };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  try {
    const body: AuthLoginPayload = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const result = await processAuthLogin(body, process.env);
    res.status(result.status).json(result.json);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Authentication error.' });
  }
}
