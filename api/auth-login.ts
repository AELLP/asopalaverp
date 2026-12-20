import { issueSessionToken } from './_authToken.js';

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
 * Server-side authentication endpoint backed by PostgreSQL SECURITY DEFINER RPC `verify_user_credentials`.
 * Verifies credentials without ever selecting or exposing password_hash/lock_pin_hash over REST,
 * and mints an HMAC-signed session token + HttpOnly cookie required by /api/r2-presign.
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

  let res: Response | null = null;
  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(`${url}/rest/v1/rpc/verify_user_credentials`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          p_username_or_email: cleanUser,
          p_plain_password: cleanPass,
        }),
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

  const rpcResult = (await res.json()) as { success?: boolean; user?: any; message?: string };
  if (!rpcResult?.success || !rpcResult?.user) {
    return {
      status: 200,
      json: {
        success: false,
        message: rpcResult?.message || 'Invalid username or password.',
      },
    };
  }

  const safeUser = {
    ...rpcResult.user,
    role_code: rpcResult.user.role_code === 'Showroom_Cashier' ? 'Cashier' : rpcResult.user.role_code,
  };
  const token = issueSessionToken(safeUser, env);

  return {
    status: 200,
    json: {
      success: true,
      token,
      user: safeUser,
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
    if (result.status === 200 && result.json?.success && result.json?.token) {
      const isHttps = String(req.headers?.['x-forwarded-proto'] || '').includes('https');
      res.setHeader(
        'Set-Cookie',
        `asopalav_session=${encodeURIComponent(result.json.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${isHttps ? '; Secure' : ''}`
      );
    }
    res.status(result.status).json(result.json);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Authentication error.' });
  }
}
