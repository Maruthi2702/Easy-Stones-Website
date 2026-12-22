import type { RequestHandler } from 'express';
import express from 'express';
import * as store from '../db/emailLog/index.ts';
import { EMAIL_KIND_IDS, bodyKeptUntil, bodyViewLine, bodyViewOf, canViewEmailLog, cleanResult, sanitizeEmailHtml } from '../utils/emailLog.ts';

/**
 * The Email log (2026-12-21; rules in src/utils/emailLog.ts).
 *
 *   GET /api/email-log?from=&to=&kind=&result=&q=&page=&limit=
 *       one page of what the app has emailed — one entry per email, with everyone it went to (`recipients`) — newest first,
 *       with the tiles' counts (of emails) for the same day and search.
 *       `from` / `to` are instants (the screen sends the viewer's local day: from ≤ sent < to); `limit` is 25 / 50 / 100.
 *   GET /api/email-log/:id
 *       one email (any of its recipients' row ids) and its message (2026-12-22): `message.state` is kept / cleared / withheld / none; the HTML only when kept,
 *       cleaned (`sanitizeEmailHtml`) — the screen still draws it in a sandboxed frame. Asked only when a row is opened.
 *
 * Needs `view_email_log`; without it the answer is 404, so a login without the switch learns nothing about the log.
 * Read-only: nothing here writes, edits or deletes a row (only `sendEmail` writes, only the retention job deletes).
 */
type Store = Pick<typeof store, 'listEmails' | 'summaryFor' | 'getEmail'>;
const ROW_ID = /^[0-9a-f]{24}$/;
/** One email as the screen reads it: everyone it went to (To before Cc) in `recipients`. */
const emailJson = (m: store.LoggedMessage) => ({
  id: m.id, sentAt: m.sentAt.toISOString(), recipients: m.recipients, subject: m.subject,
  kind: m.kind, result: m.result, error: m.error, runtime: m.runtime
});

const ALLOWED_LIMITS = [25, 50, 100];
const instant = (raw: unknown): Date | undefined | null => {
  if (raw == null || raw === '') return undefined;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
};

export default function createEmailLogRouter({ authenticate, data = store }: { authenticate: RequestHandler; data?: Store }) {
  const router = express.Router();

  router.get('/', authenticate, async (req, res) => {
    if (!canViewEmailLog(req.user)) return res.status(404).json({ message: 'Not found.' });
    const from = instant(req.query.from), to = instant(req.query.to);
    if (from === null || to === null) return res.status(400).json({ message: 'That date isn’t valid.', code: 'date' });
    const kind = typeof req.query.kind === 'string' && EMAIL_KIND_IDS.includes(req.query.kind) ? req.query.kind : undefined;
    const result = cleanResult(req.query.result) || undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : undefined;
    const asked = Number(req.query.limit);
    const limit = ALLOWED_LIMITS.includes(asked) ? asked : 50;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    try {
      const filters = { from, to, q };
      const [list, summary] = await Promise.all([
        data.listEmails({ ...filters, kind, result, limit, offset: (page - 1) * limit }),
        data.summaryFor(filters)
      ]);
      res.json({
        total: list.total, page, limit, summary,
        rows: list.rows.map(emailJson)
      });
    } catch (error) {
      console.error('Email log read failed:', error);
      res.status(500).json({ message: 'Couldn’t load the email log.' });
    }
  });

  router.get('/:id', authenticate, async (req, res) => {
    if (!canViewEmailLog(req.user)) return res.status(404).json({ message: 'Not found.' });
    const id = String(req.params.id);
    if (!ROW_ID.test(id)) return res.status(404).json({ message: 'That email isn’t in the log.' });
    try {
      const found = await data.getEmail(id);
      if (!found) return res.status(404).json({ message: 'That email isn’t in the log.' });
      const state = bodyViewOf(found.message.bodyState, Boolean(found.body));
      // Holds the message, which may hold customer details: never kept by a shared cache.
      res.set('Cache-Control', 'private, no-store');
      res.json({
        email: emailJson(found.message),
        message: {
          state,
          note: bodyViewLine(state),
          html: found.body ? sanitizeEmailHtml(found.body.html) : '',
          text: found.body?.text ?? '',
          truncated: found.body?.truncated ?? false,
          keptUntil: state === 'kept' ? bodyKeptUntil(found.message.sentAt).toISOString() : null
        }
      });
    } catch (error) {
      console.error('Email log read failed:', error);
      res.status(500).json({ message: 'Couldn’t load that email.' });
    }
  });

  return router;
}
