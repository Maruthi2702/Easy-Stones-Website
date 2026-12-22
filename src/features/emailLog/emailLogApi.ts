import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import type { ErrorBody } from '../../types/api';

/**
 * The Email log's calls (src/routes/emailLog.ts): GET /api/email-log for a page, GET /api/email-log/:id for one opened row and its
 * message. Each resolves the answer or throws an Error to show as is.
 */
export type Recipient = { address: string; role: 'to' | 'cc' };
/** One email: everyone it went to is in `recipients` (To before Cc); `id` is the first recipient's row. */
export type EmailRow = {
  id: string; sentAt: string; recipients: Recipient[]; subject: string; kind: string; result: string; error: string; runtime: string;
};
export type EmailSummary = { total: number; failed: number; byKind: Record<string, number> };
export type EmailPage = { total: number; page: number; limit: number; summary: EmailSummary; rows: EmailRow[] };
export type EmailQuery = { from?: string; to?: string; kind?: string; result?: string; q?: string; page: number; limit: number };

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_URL}${path}`, { signal });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new Error('Couldn’t reach the server. Check your connection and try again.');
  }
  const data: ErrorBody = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `Something went wrong (${res.status}).`);
  return data as unknown as T;
}

export async function loadEmails(query: EmailQuery, signal?: AbortSignal): Promise<EmailPage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
  return getJson<EmailPage>(`/api/email-log?${params}`, signal);
}

/** One opened row: the row again, and what the log kept of its message (`state`: kept / cleared / withheld / none). */
export type EmailMessage = {
  state: 'kept' | 'cleared' | 'withheld' | 'none'; note: string; html: string; text: string; truncated: boolean; keptUntil: string | null;
};
export type EmailDetail = { email: EmailRow; message: EmailMessage };

export async function loadEmail(id: string, signal?: AbortSignal): Promise<EmailDetail> {
  return getJson<EmailDetail>(`/api/email-log/${encodeURIComponent(id)}`, signal);
}
