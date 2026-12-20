import crypto from 'node:crypto';
import { extractTokenFromHeaders, verifySessionToken } from './_authToken.js';

export interface R2PresignPayload {
  action: 'put' | 'delete';
  folder?: 'receipts' | 'signatures';
  ext?: string;
  key?: string;
}

interface R2ServerEnv {
  accountId: string;
  bucketName: string;
  publicDomain: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function getServerR2Env(env: Record<string, string | undefined>): R2ServerEnv {
  return {
    accountId: (env.R2_ACCOUNT_ID || env.VITE_CLOUDFLARE_ACCOUNT_ID || env.VITE_R2_ACCOUNT_ID || '').trim(),
    bucketName: (env.R2_BUCKET_NAME || env.VITE_R2_BUCKET_NAME || 'asopalav-erp-media').trim(),
    publicDomain: (env.R2_PUBLIC_DOMAIN || env.VITE_R2_PUBLIC_DOMAIN || 'https://pub-5c613915e11142e0af82109d818863e1.r2.dev')
      .trim()
      .replace(/\/+$/, ''),
    accessKeyId: (env.R2_ACCESS_KEY_ID || env.VITE_R2_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: (env.R2_SECRET_ACCESS_KEY || env.VITE_R2_SECRET_ACCESS_KEY || '').trim(),
  };
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmac(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function getSigningKey(secretKey: string, dateStamp: string, region: string = 'auto', service: string = 's3'): Buffer {
  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

function buildUniqueKey(folder: 'receipts' | 'signatures', extRaw?: string): string {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = pad(ist.getUTCDate());
  const month = pad(ist.getUTCMonth() + 1);
  const year = ist.getUTCFullYear();
  const hours = pad(ist.getUTCHours());
  const minutes = pad(ist.getUTCMinutes());
  const seconds = pad(ist.getUTCSeconds());
  const rand = crypto.randomBytes(3).toString('hex');
  const safeExt = (extRaw || 'webp').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'webp';
  return `${folder}/${year}-${month}/${folder}_${day}-${month}-${year}_${hours}-${minutes}-${seconds}_${rand}.${safeExt}`;
}

/**
 * Generates short-lived presigned PUT URLs or executes authorized R2 object deletions strictly server-side.
 */
export async function processR2Presign(
  body: R2PresignPayload,
  env: Record<string, string | undefined> = process.env
): Promise<{ status: number; json: Record<string, any> }> {
  const cfg = getServerR2Env(env);
  if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucketName) {
    return {
      status: 500,
      json: { error: 'Server R2 credentials are not configured in environment variables.' },
    };
  }

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.substring(0, 8);
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  if (body.action === 'put') {
    const folder = body.folder === 'signatures' ? 'signatures' : 'receipts';
    const key = buildUniqueKey(folder, body.ext);
    const uri = `/${cfg.bucketName}/${key}`;

    const params: [string, string][] = [
      ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
      ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
      ['X-Amz-Date', amzDate],
      ['X-Amz-Expires', '120'],
      ['X-Amz-SignedHeaders', 'host'],
    ];
    params.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const canonicalQuery = params
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');

    const canonicalRequest = [
      'PUT',
      uri,
      canonicalQuery,
      `host:${host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp);
    const signature = hmac(signingKey, stringToSign).toString('hex');

    return {
      status: 200,
      json: {
        presignedUrl: `https://${host}${uri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
        publicUrl: `${cfg.publicDomain}/${key}`,
        key,
      },
    };
  }

  if (body.action === 'delete') {
    const key = (body.key || '').replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '');
    if (!key || (!key.startsWith('receipts/') && !key.startsWith('signatures/'))) {
      return { status: 403, json: { error: 'Forbidden R2 key path.' } };
    }

    const uri = `/${cfg.bucketName}/${key}`;
    const payloadHash = sha256Hex('');
    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = ['DELETE', uri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
    const signature = hmac(getSigningKey(cfg.secretAccessKey, dateStamp), stringToSign).toString('hex');

    const r2Res = await fetch(`https://${host}${uri}`, {
      method: 'DELETE',
      headers: {
        'x-amz-date': amzDate,
        'x-amz-content-sha256': payloadHash,
        Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      },
    });

    return {
      status: r2Res.ok || r2Res.status === 204 ? 200 : r2Res.status,
      json: { ok: r2Res.ok || r2Res.status === 204 },
    };
  }

  return { status: 400, json: { error: 'Invalid action.' } };
}

export const DELETE_ALLOWED_ROLES = new Set(['Super_Admin', 'Admin', 'Developer', 'Store_Manager']);

export async function resolveAuthenticatedCaller(
  req: any,
  env: Record<string, string | undefined>
): Promise<{ uid: string; role_code: string } | null> {
  const token = extractTokenFromHeaders(req.headers || {});
  if (!token) return null;

  // 1. Primary verification: validate live Supabase Auth JWT directly with Supabase Auth
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = (env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (supabaseUrl && supabaseKey && token.split('.').length === 3) {
    try {
      const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(6000),
      });
      if (userRes.ok) {
        const authUser = (await userRes.json()) as any;
        const erpId = String(authUser?.app_metadata?.erp_user_id || authUser?.id || '');
        const roleCode = String(authUser?.app_metadata?.role_code || 'Cashier');
        if (erpId) {
          return { uid: erpId, role_code: roleCode };
        }
      }
    } catch {}
  }

  // 2. Fallback: verify HMAC session token signed by /api/auth-login
  const hmacSession = verifySessionToken(token, env);
  if (hmacSession) {
    return { uid: hmacSession.uid, role_code: hmacSession.role_code };
  }

  return null;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const caller = await resolveAuthenticatedCaller(req, process.env);
  if (!caller) {
    res.status(401).json({ error: 'Unauthorized: Valid signed-in session required.' });
    return;
  }

  try {
    const body: R2PresignPayload = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    if (body?.action === 'delete' && !DELETE_ALLOWED_ROLES.has(caller.role_code)) {
      res.status(403).json({ error: 'Forbidden: Only Admin or Store Manager can delete stored media.' });
      return;
    }
    const result = await processR2Presign(body, process.env);
    res.status(result.status).json(result.json);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to presign R2 request.' });
  }
}
