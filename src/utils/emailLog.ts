/**
 * The Email log (2026-12-21; owner's ask after "did the visit reminder go to everyone or only me?" took a log hunt to answer).
 * Rules shared by the server (src/services/emailLog.ts, src/routes/emailLog.ts) and the screen (src/features/emailLog/).
 * Pure: no database, no DOM. Tested in emailLog.test.ts.
 *
 *   What it holds  one row per recipient of every email `sendEmail` hands over: time, address, to / cc, subject, the feature
 *                  that sent it (`kind`), the result and which server sent it. Never an attachment.
 *   The message    (2026-12-22, owner's ask) the email's HTML is kept once per email, shared by its rows, for 30 days
 *                  (`EMAIL_BODY_RETENTION_DAYS`), then cleared by the same retention job; the row and subject stay the year.
 *                  Never kept for an email that holds a sign-in or password link (`BODY_NEVER_KEPT_KINDS`, or the sender's
 *                  `keepBody: false`), because anyone who can open the log could use it. Shown only when a row is opened,
 *                  cleaned (`sanitizeEmailHtml`) and drawn in a sandboxed frame that runs no script and loads nothing
 *                  from the internet (`emailFrameDoc`).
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
  { id: 'weekly_report', label: 'Weekly report' },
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

// ── The message (2026-12-22) ────────────────────────────────────────────────────────────────────────────────────────────

export const EMAIL_BODY_RETENTION_DAYS = 30;
/** Longest HTML kept, in characters. A bigger email keeps its words only (`truncated`), cut to the same length. */
export const BODY_MAX = 500_000;
/**
 * Emails whose message is never kept: they hold a link that signs someone in or sets their password, and anyone who can
 * open the log could use it. A sender outside these kinds with such a link passes `keepBody: false` (the supplier portal's
 * invite and reset).
 */
export const BODY_NEVER_KEPT_KINDS: readonly string[] = ['account_setup'];

/** What the log keeps of one email's message. */
export type KeptBody = { html: string; text: string; truncated: boolean };
/** 'kept' (or kept and since cleared), 'withheld' (held a sign-in link), 'none' (sent before messages were kept). */
export type BodyState = 'none' | 'kept' | 'withheld';
export const BODY_STATES: readonly BodyState[] = ['none', 'kept', 'withheld'];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const decodeEntities = (s: string) => s
  .replace(/&#(\d{1,7});/g, (m, n) => { const c = Number(n); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; })
  .replace(/&#x([0-9a-f]{1,6});/gi, (m, n) => { const c = parseInt(n, 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; })
  .replace(/&([a-z]+|#39);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

/** An email's words without its markup: blocks and line breaks become new lines, style and script blocks are dropped. */
export function htmlToText(html: unknown): string {
  const s = String(html ?? '')
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|table|ul|ol|section|blockquote)\s*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(s)
    .split('\n').map(line => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * What to keep of a message about to be logged, or null when nothing is kept (`BODY_NEVER_KEPT_KINDS`, `keepBody: false`,
 * an empty message). A message over `BODY_MAX` keeps its words only, cut, so the log never stores a broken half of an HTML page.
 */
export function bodyToKeep(html: unknown, { kind, keepBody }: { kind?: string; keepBody?: boolean } = {}): KeptBody | null {
  if (keepBody === false || BODY_NEVER_KEPT_KINDS.includes(cleanKind(kind))) return null;
  const raw = typeof html === 'string' ? html : '';
  if (!raw.trim()) return null;
  if (raw.length <= BODY_MAX) return { html: raw, text: '', truncated: false };
  const text = htmlToText(raw);
  return { html: '', text: text.length > BODY_MAX ? `${text.slice(0, BODY_MAX - 1)}…` : text, truncated: true };
}

/** Whether a message was meant to be kept (a row's `bodyState`), before any is written. */
export const bodyStateFor = (html: unknown, opts: { kind?: string; keepBody?: boolean } = {}): BodyState =>
  bodyToKeep(html, opts) ? 'kept' : (opts.keepBody === false || BODY_NEVER_KEPT_KINDS.includes(cleanKind(opts.kind)) ? 'withheld' : 'none');

const DAY_MS = 24 * 60 * 60 * 1000;
/** Messages sent before this are cleared at `now`. */
export const bodyRetentionCutoff = (now: Date = new Date()) => new Date(now.getTime() - EMAIL_BODY_RETENTION_DAYS * DAY_MS);
/** When a message sent at `sentAt` is cleared. */
export const bodyKeptUntil = (sentAt: Date) => new Date(sentAt.getTime() + EMAIL_BODY_RETENTION_DAYS * DAY_MS);

/** What an opened row says about its message. */
export type BodyView = 'kept' | 'cleared' | 'withheld' | 'none';
export function bodyViewOf(state: string, hasBody: boolean): BodyView {
  if (hasBody) return 'kept';
  if (state === 'kept') return 'cleared';
  return state === 'withheld' ? 'withheld' : 'none';
}
export const bodyViewLine = (view: BodyView): string => ({
  kept: '',
  cleared: `The message was cleared ${EMAIL_BODY_RETENTION_DAYS} days after it was sent. Only the subject is kept.`,
  withheld: 'This email holds a sign-in or password link, so its message is never kept.',
  none: 'This email was sent before messages were kept, so only the subject is kept.'
}[view]);

const DROP_ELEMENTS = 'script|iframe|frame|frameset|object|embed|applet|form|input|button|textarea|select|meta|link|base|portal|noscript|template|svg|math';
/**
 * Takes out what could run, load or send anything: script and embedding elements, forms, meta / link / base, every `on…`
 * attribute, and javascript:, vbscript: and data: (other than pictures) addresses. Not a full HTML sanitizer: the frame
 * the screen draws it in (`emailFrameDoc`: sandboxed, no script, nothing loaded from outside) is the real guard; this keeps
 * the API itself from handing out a live script.
 */
export function sanitizeEmailHtml(html: unknown): string {
  let s = String(html ?? '');
  const paired = new RegExp(`<(${DROP_ELEMENTS})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
  const single = new RegExp(`<\\/?(${DROP_ELEMENTS})\\b[^>]*>`, 'gi');
  // Repeat until nothing changes, so a tag hidden inside another (<scr<script>ipt>) cannot come back together.
  for (let i = 0, before = ''; before !== s && i < 10; i++) {
    before = s;
    s = s.replace(paired, '').replace(single, '');
    s = s.replace(/[\s/](on[a-z]+|formaction|srcset|ping|background)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' ');
    s = s.replace(/([\s/](?:href|src|action|xlink:href|poster|cite|lowsrc|dynsrc)\s*=\s*)("|')?\s*(?:javascript|vbscript|data(?!:image\/(?:png|gif|jpe?g|webp);))\s*:[^"'\s>]*\2?/gi, '$1"#"');
  }
  return s;
}

/**
 * The page the screen draws one message in, as an iframe's srcdoc with `sandbox=""`: its own Content-Security-Policy lets
 * nothing load (no remote pictures, fonts or tracking pixels; only pictures carried inside the email) and nothing run.
 */
export const EMAIL_FRAME_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";
export function emailFrameDoc(html: unknown): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${EMAIL_FRAME_CSP}">`
    + '<meta name="referrer" content="no-referrer"><style>html,body{margin:0;padding:12px;background:#fff;color:#1b1c1f;'
    + 'font-family:Inter,Arial,sans-serif;word-wrap:break-word}img{max-width:100%;height:auto}</style></head>'
    + `<body>${sanitizeEmailHtml(html)}</body></html>`;
}
