import { issueSessionToken } from './_authToken.js';

export interface AuthLoginPayload {
  username: string;
  password: string;
}

function getServerSupabaseEnv(env: Record<string, string | undefined>) {
  return {
    url: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    key: (
      env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      env.VITE_SUPABASE_ANON_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      ''
    ).trim(),
  };
}

/**
 * Proxies login to Supabase Edge Function `erp-auth`, returning both the verified
 * Supabase Auth JWT session (`access_token` + `refresh_token`) and an HMAC API token.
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
      res = await fetch(`${url}/functions/v1/erp-auth`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          action: 'login',
          username: cleanUser,
          password: cleanPass,
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok || res.status < 500) break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
  }
  if (!res) {
    throw lastErr || new Error('Could not reach authentication server');
  }

  const edgeJson = (await res.json()) as { success?: boolean; user?: any; session?: any; message?: string };
  if (!res.ok || !edgeJson?.success || !edgeJson?.user) {
    return {
      status: res.ok ? 200 : res.status,
      json: {
        success: false,
        message: edgeJson?.message || 'Invalid username or password.',
      },
    };
  }

  const safeUser = {
    ...edgeJson.user,
    role_code: edgeJson.user.role_code === 'Showroom_Cashier' ? 'Cashier' : edgeJson.user.role_code,
  };
  const token = issueSessionToken(safeUser, env);

  return {
    status: 200,
    json: {
      success: true,
      token,
      session: edgeJson.session || null,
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
