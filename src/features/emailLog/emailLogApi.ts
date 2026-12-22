import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import type { ErrorBody } from '../../types/api';

/** The Email log's one call, GET /api/email-log (src/routes/emailLog.ts). Resolves the body or throws an Error to show as is. */
export type EmailRow = {
  id: string; sentAt: string; to: string; role: 'to' | 'cc'; subject: string; kind: string; result: string; error: string; runtime: string;
};
export type EmailSummary = { total: number; failed: number; byKind: Record<string, number> };
export type EmailPage = { total: number; page: number; limit: number; summary: EmailSummary; rows: EmailRow[] };
export type EmailQuery = { from?: string; to?: string; kind?: string; result?: string; q?: string; page: number; limit: number };

export async function loadEmails(query: EmailQuery, signal?: AbortSignal): Promise<EmailPage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/email-log?${params}`, { signal });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new Error('Couldn’t reach the server. Check your connection and try again.');
  }
  const data: ErrorBody = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `Something went wrong (${res.status}).`);
  return data as unknown as EmailPage;
}
