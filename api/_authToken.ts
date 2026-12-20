import crypto from 'node:crypto';

export interface SessionTokenPayload {
  uid: string;
  username: string;
  role_code: string;
  iat: number;
  exp: number;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getSigningSecret(env: Record<string, string | undefined>): string {
  return (
    env.SESSION_SECRET ||
    env.R2_SECRET_ACCESS_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.VITE_R2_SECRET_ACCESS_KEY ||
    ''
  ).trim();
}

export function issueSessionToken(
  user: { id: string; username: string; role_code: string },
  env: Record<string, string | undefined> = process.env
): string | null {
  const secret = getSigningSecret(env);
  if (!secret) return null;

  const now = Date.now();
  const payload: SessionTokenPayload = {
    uid: String(user.id || ''),
    username: String(user.username || ''),
    role_code: String(user.role_code || 'Cashier'),
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const secret = getSigningSecret(env);
  if (!secret) return null;

  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed || !parsed.uid || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractTokenFromHeaders(headers: Record<string, string | string[] | undefined>): string | null {
  const rawAuth = headers?.authorization || headers?.Authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  const rawCookie = headers?.cookie || headers?.Cookie;
  const cookieHeader = Array.isArray(rawCookie) ? rawCookie[0] : rawCookie;
  if (typeof cookieHeader === 'string') {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0 && part.slice(0, idx).trim() === 'asopalav_session') {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
  }

  return null;
}
