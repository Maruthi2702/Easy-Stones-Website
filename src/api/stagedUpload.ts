/**
 * Sends a big file straight to S3 (src/services/stagedUploads.ts) and answers the key the server will read it from.
 * Answers null whenever that is not possible — staging is off (404), the file is small, the network or the bucket
 * refuses — so the caller sends the file the way it always did. It never throws for those reasons: the old way is the fallback.
 */
import { authFetch } from './authFetch';

/** Files at or under this go the ordinary way (one request is fine). Matches STAGE_OVER_BYTES on the server. */
export const STAGE_OVER_BYTES = 4 * 1024 * 1024;

type Presigned = { url: string; fields: Record<string, string>; key: string };

export async function stageFile(
  file: File, purpose: string, onProgress: (fraction: number) => void, signal?: AbortSignal
): Promise<{ stagedKey: string } | null> {
  if (file.size <= STAGE_OVER_BYTES) return null;
  let presigned: Presigned;
  try {
    const res = await authFetch('/api/uploads/presign', { method: 'POST', body: JSON.stringify({ purpose, filename: file.name, size: file.size }), signal });
    if (!res.ok) return null;
    presigned = await res.json();
    if (!presigned?.url || !presigned.key || !presigned.fields) return null;
  } catch { return null; }

  const form = new FormData();
  for (const [name, value] of Object.entries(presigned.fields)) form.append(name, value);
  form.append('Content-Type', file.type || 'application/octet-stream');
  form.append('file', file); // S3 wants the file last

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', presigned.url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => resolve(null);   // a missing CORS rule looks like this: use the old way
    xhr.onabort = () => resolve(null);
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? { stagedKey: presigned.key } : null);
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}
