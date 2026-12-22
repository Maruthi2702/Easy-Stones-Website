import type { RequestHandler } from 'express';
import express from 'express';
import * as store from '../db/emailLog/index.ts';
import { EMAIL_KIND_IDS, canViewEmailLog, cleanResult } from '../utils/emailLog.ts';

/**
 * The Email log (2026-12-21; rules in src/utils/emailLog.ts).
 *
 *   GET /api/email-log?from=&to=&kind=&result=&q=&page=&limit=
 *       one page of what the app has emailed, newest first, with the tiles' counts for the same day and search.
 *       `from` / `to` are instants (the screen sends the viewer's local day: from ≤ sent < to); `limit` is 25 / 50 / 100.
 *
 * Needs `view_email_log`; without it the answer is 404, so a login without the switch learns nothing about the log.
 * Read-only: nothing here writes, edits or deletes a row (only `sendEmail` writes, only the retention job deletes).
 */
type Store = Pick<typeof store, 'listEmails' | 'summaryFor'>;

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
        rows: list.rows.map(r => ({
          id: r.id, sentAt: r.sentAt.toISOString(), to: r.toAddress, role: r.role, subject: r.subject,
          kind: r.kind, result: r.result, error: r.error, runtime: r.runtime
        }))
      });
    } catch (error) {
      console.error('Email log read failed:', error);
      res.status(500).json({ message: 'Couldn’t load the email log.' });
    }
  });

  return router;
}
