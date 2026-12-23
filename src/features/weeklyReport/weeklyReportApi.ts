import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import type { Facts, Sections, Standing, TeamCounts, Week } from '../../utils/weeklyReport';

/**
 * The Weekly Report's calls (src/routes/weeklyReports.ts). Each resolves the answer or throws an `ApiError` whose message can be
 * shown as it is; `code` and `status` say what kind (a 409 'stale' is a conflict, a TypeError-turned-`network` is no signal).
 */
export class ApiError extends Error {
  status: number;
  code: string;
  body: Record<string, unknown>;
  constructor(status: number, code: string, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status; this.code = code; this.body = body;
  }
}

export type DraftInfo = { state: 'none' | 'running' | 'done' | 'failed'; source: string; note: string };
export type Person = { name: string; email: string };
export type ReportView = {
  id: string; userId: string; userName: string; branch: string; weekStart: string; weekEnd: string; status: 'draft' | 'sent';
  sections: Sections; dismissed: string[]; draft: DraftInfo;
  sentAt: string | null; sentLate: boolean; readAt: string | null; reopenedCount: number; updatedAt: string; dueAt: string;
  recipients: { to: Person | null; cc: Person | null }; standing: Standing;
};
export type OpenAnswer = {
  week: Week; now: string; mine: boolean; report: ReportView; facts: Facts | null; changedSinceDraft: boolean;
  reportsTo: { id: string; name: string; email: string } | null; problems: string[];
  lastWeek: { week: Week; state: 'unsent' } | null;
};
export type TeamRow = {
  userId: string; name: string; branch: string; reportsTo: string; reportId: string | null; standing: Standing; label: string;
  sentAt: string | null; readAt: string | null; read: boolean; toMe: boolean; dueAt: string;
};
export type TeamAnswer = { week: Week; previous: Week; next: Week; now: string; rows: TeamRow[]; counts: TeamCounts };

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_URL}${path}`, {
      method, signal,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError(0, 'network', 'Couldn’t reach the server. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.code || ''), String(data.message || data.error || `Something went wrong (${res.status}).`), data);
  return data as T;
}

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) s.set(k, v);
  const text = s.toString();
  return text ? `?${text}` : '';
};

export const openWeek = (week?: string, userId?: string, signal?: AbortSignal) => call<OpenAnswer>('GET', `/api/weekly-reports${q({ week, user: userId })}`, undefined, signal);
export const loadTeam = (week?: string, signal?: AbortSignal) => call<TeamAnswer>('GET', `/api/weekly-reports/team${q({ week })}`, undefined, signal);
export const saveReport = (id: string, expectedUpdatedAt: string, sections: Sections) =>
  call<{ updatedAt: string; sections: Sections }>('PUT', `/api/weekly-reports/${id}`, { expectedUpdatedAt, sections });
export const draftReport = (id: string, kind: 'draft' | 'refresh') => call<{ started: boolean; report: ReportView }>('POST', `/api/weekly-reports/${id}/${kind}`);
export const sendReport = (id: string) => call<{ alreadySent: boolean; report: ReportView }>('POST', `/api/weekly-reports/${id}/send`);
export const reopenReport = (id: string, reason: string) => call<{ report: ReportView }>('POST', `/api/weekly-reports/${id}/reopen`, { reason });
