/**
 * The Email log (2026-12-21; owner's ask after "did the visit reminder go to everyone or only me?" took a log hunt to answer).
 * Rules shared by the server (src/services/emailLog.ts, src/routes/emailLog.ts) and the screen (src/features/emailLog/).
 * Pure: no database, no DOM. Tested in emailLog.test.ts.
 *
 *   What it holds  one row per recipient of every email `sendEmail` hands over: time, address, to / cc, subject, the feature
 *                  that sent it (`kind`), the result and which server sent it. Never the body, an attachment or a link.
 *   Who sees it    a role with `view_email_log` (Users & Roles → Email log). Nobody holds it until an admin ticks it; a login
 *                  without it gets 404, so the log's existence is not confirmed to it.
 *   How long       a year (`EMAIL_LOG_RETENTION_DAYS`), removed by the location retention job.
 *   "Sent"         means SES or the Gmail backup accepted it, not that it reached an inbox (bounces are not tracked).
 */
export const VIEW_EMAIL_LOG = 'view_email_log';
export const EMAIL_LOG_RETENTION_DAYS = 365;
/** Longest subject or error kept. */
export const SUBJECT_MAX = 300;
export const ERROR_MAX = 300;

export const canViewEmailLog = (user: { permissions?: string[] } | null | undefined) =>
  Boolean(user?.permissions?.includes(VIEW_EMAIL_LOG));

/** Every feature that sends email. A new sender is added here, with the label the screen shows. */
export const EMAIL_KINDS = [
  { id: 'visit_reminder', label: 'Visit reminder' },
  { id: 'receipt_reminder', label: 'Receipt reminder' },
  { id: 'receipt_question', label: 'Receipt question' },
  { id: 'statement_notice', label: 'Statement notice' },
  { id: 'daily_report', label: 'Daily Report' },
  { id: 'selection_sheet', label: 'Selection sheet' },
  { id: 'check_in_alert', label: 'Check-in alert' },
  { id: 'transfer_arrival', label: 'Transfer arrival' },
  { id: 'supplier', label: 'Supplier' },
  { id: 'account_setup', label: 'Account setup' },
  { id: 'contact_form', label: 'Contact form' },
  { id: 'geocode_alert', label: 'Geocoding alert' },
  { id: 'other', label: 'Other' }
] as const;

export type EmailKind = typeof EMAIL_KINDS[number]['id'];
export const EMAIL_KIND_IDS: readonly string[] = EMAIL_KINDS.map(k => k.id);

/** A kind the code does not know (an old row, a typo) is "other"; it never throws. */
export const cleanKind = (raw: unknown): EmailKind =>
  (typeof raw === 'string' && EMAIL_KIND_IDS.includes(raw) ? raw : 'other') as EmailKind;

export const kindLabel = (kind: string): string => EMAIL_KINDS.find(k => k.id === kind)?.label ?? 'Other';

export type EmailLogResult = 'sent' | 'sent_backup' | 'failed';
export const EMAIL_RESULTS: readonly { id: EmailLogResult; label: string }[] = [
  { id: 'sent', label: 'Sent' },
  { id: 'sent_backup', label: 'Sent by Gmail backup' },
  { id: 'failed', label: 'Failed' }
];
export const resultLabel = (result: string): string => EMAIL_RESULTS.find(r => r.id === result)?.label ?? result;
export const cleanResult = (raw: unknown): EmailLogResult | '' =>
  (EMAIL_RESULTS.some(r => r.id === raw) ? raw : '') as EmailLogResult | '';

/** What `sendEmail` answered, in the log's words. */
export function resultOf(r: { success: boolean; via?: 'ses' | 'smtp' | null }): EmailLogResult {
  if (!r.success) return 'failed';
  return r.via === 'smtp' ? 'sent_backup' : 'sent';
}

/** Cut to `max` characters with an ellipsis, whitespace collapsed. */
const cut = (raw: unknown, max: number) => {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
export const cleanSubject = (raw: unknown) => cut(raw, SUBJECT_MAX);
export const cleanError = (raw: unknown) => cut(raw, ERROR_MAX);

export type Recipient = { address: string; role: 'to' | 'cc' };

/** The people one email went to: each address once (lower case), To before Cc, a copied person already in To not repeated. */
export function recipientsOf(to: string | string[] | undefined, cc?: string | string[]): Recipient[] {
  const split = (v: string | string[] | undefined) =>
    (Array.isArray(v) ? v : [v ?? '']).flatMap(s => String(s).split(/[,;]/)).map(s => s.trim().toLowerCase()).filter(Boolean);
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const [list, role] of [[split(to), 'to'], [split(cc), 'cc']] as const) {
    for (const address of list) {
      if (seen.has(address)) continue;
      seen.add(address);
      out.push({ address, role });
    }
  }
  return out;
}

type Env = Record<string, string | undefined>;
/**
 * Which server is sending: 'render', or 'lambda:<what it is>' — the function's own name wins
 * ('easy-surfaces-prod-api-ops' → 'lambda:ops', '…-prod-jobs' → 'lambda:jobs'), so the jobs function is never mistaken for an API module.
 */
export function runtimeName(env: Env = process.env): string {
  const fn = env.AWS_LAMBDA_FUNCTION_NAME;
  if (fn) {
    const named = /-(?:prod|dev|staging)-(?:api-)?([a-z0-9-]+)$/.exec(fn);
    return `lambda:${named?.[1] ?? fn}`;
  }
  return env.RUNTIME === 'lambda' ? `lambda:${env.MODULE || 'api'}` : 'render';
}

/** "render" → "Render"; "lambda:jobs" → "AWS · jobs" (what the screen shows). */
export function runtimeLabel(runtime: string): string {
  if (!runtime) return '';
  if (runtime === 'render') return 'Render';
  return runtime.startsWith('lambda:') ? `AWS · ${runtime.slice(7)}` : runtime;
}

/** The oldest row kept at `now`. */
export const retentionCutoff = (now: Date = new Date()) => new Date(now.getTime() - EMAIL_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);

/** One line saying what is on screen: "Showing 1–50 of 312" comes from Pagination; this is the empty state. */
export const emptyLine = (filtered: boolean) => filtered ? 'No emails match these filters.' : 'No emails have been logged yet.';
