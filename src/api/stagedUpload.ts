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

/**
 * The request body for a route that takes one uploaded file (adoptStaged on the server): the ordinary multipart form, or —
 * for a big file, when staging is on — a JSON body naming the staged copy. Either way the route reads the same thing.
 * `fields` are the other form values; `field` is the file's form name (default "file").
 * authFetch leaves a FormData body alone and sends a string as JSON, so pass the result straight in as `body`.
 */
export async function fileBody(
  file: File, purpose: string, fields: Record<string, string | undefined> = {}, opts: { field?: string; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}
): Promise<FormData | string> {
  const staged = await stageFile(file, purpose, opts.onProgress ?? (() => {}), opts.signal);
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Record<string, string>;
  if (staged) return JSON.stringify({ ...clean, stagedKey: staged.stagedKey, filename: file.name, contentType: file.type });
  const form = new FormData();
  for (const [k, v] of Object.entries(clean)) form.append(k, v);
  form.append(opts.field ?? 'file', file);
  return form;
}

/**
 * A photo or PDF already held as a data URL (visit and receipt attachments), as the JSON body the route takes. Under the limit
 * (nearly every photo, which the browser has shrunk) `data` is the data URL, as before; a big one (a PDF) is sent to S3 and the
 * body names it instead (the server's stagedDataUrl turns it back). `extra` rides in the body either way.
 */
export async function dataUrlBody(dataUrl: string, purpose: string, extra: Record<string, unknown> = {}): Promise<string> {
  // base64 is 4 characters for 3 bytes
  if (dataUrl.startsWith('data:') && dataUrl.length * 0.75 > STAGE_OVER_BYTES) {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const name = blob.type === 'application/pdf' ? 'file.pdf' : 'file';
      const staged = await stageFile(new File([blob], name, { type: blob.type }), purpose, () => {});
      if (staged) return JSON.stringify({ ...extra, stagedKey: staged.stagedKey, filename: name, contentType: blob.type });
    } catch { /* the ordinary way below */ }
  }
  return JSON.stringify({ ...extra, data: dataUrl });
}
