/**
 * ==============================================================================
 * ASOPALAV ERP — CLOUDFLARE R2 OBJECT STORAGE GATEWAY (Server-Presigned Uploads)
 * ==============================================================================
 * Zero Cloudflare R2 secrets exist in browser JavaScript.
 * Uploads request a short-lived (120s) presigned PUT URL from /api/r2-presign
 * and transfer compressed WebP bytes directly from browser -> Cloudflare R2 CDN.
 * ==============================================================================
 */

import { getStoredCloudConfig } from '@/store/cloudConfigStore';
import { fetchWithTimeoutAndRetry, getAdaptiveTimeoutMs, isSlowConnection } from '@/lib/networkResilience';
import { supabase } from '@/lib/supabase';

// Safe public configuration retrieval (secrets live strictly on server)
export const getR2Config = () => {
  const current = getStoredCloudConfig();
  return {
    accountId: current.cloudflareAccountId || import.meta.env.VITE_CLOUDFLARE_ACCOUNT_ID || import.meta.env.VITE_R2_ACCOUNT_ID || '',
    bucketName: current.r2BucketName || import.meta.env.VITE_R2_BUCKET_NAME || 'asopalav-erp-media',
    publicDomain: (current.r2PublicDomain || import.meta.env.VITE_R2_PUBLIC_DOMAIN || 'https://pub-5c613915e11142e0af82109d818863e1.r2.dev').replace(/\/+$/, ''),
  };
};

// Backwards-compatible stubs for any external callers
export const s3Client = null;
export const reinitializeR2 = () => null;

/**
 * Compresses an image client-side to an optimized WebP Blob to save bandwidth and storage.
 */
export async function compressImageToBlob(
  file: File | Blob,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.82
): Promise<{ blob: Blob; contentType: string; ext: string }> {
  if (file.type && !file.type.startsWith('image/')) {
    return {
      blob: file,
      contentType: file.type || 'application/octet-stream',
      ext: file instanceof File ? file.name.split('.').pop() || 'bin' : 'bin',
    };
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              if (blob) {
                resolve({ blob, contentType: 'image/webp', ext: 'webp' });
              } else {
                canvas.toBlob(
                  (jpegBlob) => {
                    resolve({
                      blob: jpegBlob || file,
                      contentType: 'image/jpeg',
                      ext: 'jpg',
                    });
                  },
                  'image/jpeg',
                  quality
                );
              }
            },
            'image/webp',
            quality
          );
        } else {
          resolve({ blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' });
        }
      };
      img.onerror = () => resolve({ blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' });
      img.src = e.target?.result as string;
    };
    reader.onerror = () => resolve({ blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' });
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads a non-profile image (receipts, signatures, settlement proofs) to Cloudflare R2
 * via a short-lived server-presigned URL from /api/r2-presign.
 *
 * GUARANTEE: Never returns a temporary blob: URL. If upload fails, throws a clear Error.
 */
export async function uploadToR2(
  file: File | Blob | Uint8Array,
  folder: 'receipts' | 'signatures' = 'receipts',
  fileName?: string
): Promise<string> {
  let uploadArrayBuffer: ArrayBuffer;
  let contentType = 'image/webp';
  let fileExt = 'webp';

  if (file instanceof File || file instanceof Blob) {
    const slowNet = isSlowConnection();
    const compressed = await compressImageToBlob(
      file,
      slowNet ? 1200 : 1600,
      slowNet ? 1200 : 1600,
      slowNet ? 0.7 : 0.82
    );
    contentType = compressed.contentType;
    fileExt = compressed.ext;
    uploadArrayBuffer = await compressed.blob.arrayBuffer();
  } else {
    uploadArrayBuffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    fileExt = fileName ? fileName.split('.').pop() || 'webp' : 'webp';
  }

  // 1. Request short-lived server-signed PUT URL (requires authenticated Supabase Auth JWT or signed session token)
  let bearerToken = typeof window !== 'undefined' ? sessionStorage.getItem('asopalav_api_token') : null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) bearerToken = session.access_token;
  } catch {}
  const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (bearerToken) authHeaders.Authorization = `Bearer ${bearerToken}`;

  const presignRes = await fetchWithTimeoutAndRetry(
    '/api/r2-presign',
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: authHeaders,
      body: JSON.stringify({ action: 'put', folder, ext: fileExt }),
    },
    {
      timeoutMs: getAdaptiveTimeoutMs(12000),
      maxRetries: 2,
      retryable: true,
      baseDelayMs: 600,
    }
  );

  if (presignRes.status === 401) {
    throw new Error('Upload session expired. Please sign out and log back in to upload receipt photos.');
  }

  if (!presignRes.ok) {
    const errText = await presignRes.text();
    throw new Error(`Upload authorization failed (HTTP ${presignRes.status}): ${errText}`);
  }

  const { presignedUrl, publicUrl } = await presignRes.json();
  if (!presignedUrl || !publicUrl) {
    throw new Error('Server returned an incomplete R2 presign payload.');
  }

  // 2. PUT compressed bytes directly to Cloudflare R2
  const uploadRes = await fetchWithTimeoutAndRetry(
    presignedUrl,
    {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: uploadArrayBuffer,
    },
    {
      timeoutMs: getAdaptiveTimeoutMs(30000),
      maxRetries: 2,
      retryable: true,
      baseDelayMs: 900,
    }
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    console.error('R2 Presigned Upload Failed HTTP', uploadRes.status, errText);
    throw new Error(`Failed to upload to Cloudflare R2 (HTTP ${uploadRes.status}). Please check network.`);
  }

  return publicUrl;
}

/**
 * Deletes an uploaded file from Cloudflare R2 via server-side endpoint /api/r2-presign.
 * Restricts deletion strictly to allowed media folders ('receipts/', 'signatures/').
 */
export async function deleteFromR2(urlOrKey: string): Promise<boolean> {
  if (!urlOrKey) return false;
  if (urlOrKey.startsWith('blob:')) return true;

  const key = urlOrKey.replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '');
  if (!key) return false;

  const ALLOWED_FOLDERS = ['receipts/', 'signatures/'];
  if (!ALLOWED_FOLDERS.some((f) => key.startsWith(f))) {
    console.warn(`[Security] Blocked unauthorized storage deletion targeting key: ${key}`);
    return false;
  }

  try {
    let bearerToken = typeof window !== 'undefined' ? sessionStorage.getItem('asopalav_api_token') : null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) bearerToken = session.access_token;
    } catch {}
    const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearerToken) authHeaders.Authorization = `Bearer ${bearerToken}`;

    const res = await fetchWithTimeoutAndRetry(
      '/api/r2-presign',
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: authHeaders,
        body: JSON.stringify({ action: 'delete', key }),
      },
      {
        timeoutMs: getAdaptiveTimeoutMs(15000),
        maxRetries: 1,
        retryable: true,
      }
    );
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok);
  } catch (err) {
    console.warn(`Failed to delete ${key} from Cloudflare R2:`, err);
    return false;
  }
}
