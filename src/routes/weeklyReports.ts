import type { Request, RequestHandler, Response } from 'express';
import express from 'express';
import { ReportError, createWeeklyReports } from '../services/weeklyReports.ts';
import type { Viewer, WeeklyReports } from '../services/weeklyReports.ts';
import { canOpenWeeklyReport } from '../utils/weeklyReport.ts';
import { displayNameOf } from '../utils/salesReps.ts';

/**
 * The Weekly Report API (2026-12-22; rules in docs/WEEKLY_REPORT_RULES.md, every rule itself in src/services/weeklyReports.ts):
 *
 *   GET  /api/weekly-reports?week=YYYY-MM-DD[&user=<id>]   your week (made empty the first time), or one SENT report you may read
 *   GET  /api/weekly-reports/team?week=                    the manager's table: who sent, sent late, hasn't, who read
 *   PUT  /api/weekly-reports/:id                           save the five sections (`expectedUpdatedAt`; 409 if stale, sent, drafting, sending)
 *   POST /api/weekly-reports/:id/draft | /refresh          write the draft in the background (the page polls GET)
 *   POST /api/weekly-reports/:id/send                      email it to "Reports to" with a PDF, and freeze it (twice = one email)
 *   POST /api/weekly-reports/:id/reopen                    back to a draft, with a reason (400 without one)
 *
 * Without one of the three switches (Users & Roles → Weekly Report) every route answers 404, so a login without them learns
 * nothing about the feature. A report you may not read is a 404 too, never a 403.
 */
const ROW_ID = /^[0-9a-f]{24}$/;
const text = (v: unknown) => (typeof v === 'string' ? v : undefined);

export const viewerOf = (req: Request): Viewer => {
  const u = (req.user ?? {}) as Record<string, unknown>;
  const id = String(req.userId || u._id || u.id || '');
  return {
    id, name: displayNameOf(u), email: String(u.email || ''), permissions: Array.isArray(u.permissions) ? (u.permissions as string[]) : [],
    doc: { id, _id: id, permissions: u.permissions, assignedLocations: u.assignedLocations, location: u.location, username: u.username, displayName: u.displayName }
  };
};

export default function createWeeklyReportsRouter({ authenticate, service = createWeeklyReports() }: { authenticate: RequestHandler; service?: WeeklyReports }) {
  const router = express.Router();

  const gate: RequestHandler = (req, res, next) => {
    if (!canOpenWeeklyReport(req.user)) return void res.status(404).json({ message: 'Not found.' });
    next();
  };
  const answer = (res: Response, run: () => Promise<unknown>) => run().then(
    (body) => { res.set('Cache-Control', 'private, no-store'); res.json(body); },
    (error) => {
      if (error instanceof ReportError) return void res.status(error.status).json({ message: error.message, code: error.code, ...error.extra });
      console.error('Weekly report failed:', error);
      res.status(500).json({ message: 'Something went wrong with the weekly report. Try again.' });
    }
  );
  const rowId = (req: Request, res: Response): string | null => {
    const id = String(req.params.id);
    if (ROW_ID.test(id)) return id;
    res.status(404).json({ message: 'That report isn’t here.', code: 'not_found' });
    return null;
  };

  router.get('/team', authenticate, gate, (req, res) => answer(res, () => service.team(viewerOf(req), text(req.query.week))));
  router.get('/', authenticate, gate, (req, res) => answer(res, () => service.open(viewerOf(req), { week: text(req.query.week), userId: text(req.query.user) })));

  router.put('/:id', authenticate, gate, (req, res) => {
    const id = rowId(req, res); if (!id) return;
    void answer(res, () => service.save(viewerOf(req), id, { expectedUpdatedAt: req.body?.expectedUpdatedAt, sections: req.body?.sections }));
  });
  router.post('/:id/draft', authenticate, gate, (req, res) => {
    const id = rowId(req, res); if (!id) return;
    void answer(res, () => service.draft(viewerOf(req), id, 'draft'));
  });
  router.post('/:id/refresh', authenticate, gate, (req, res) => {
    const id = rowId(req, res); if (!id) return;
    void answer(res, () => service.draft(viewerOf(req), id, 'refreshed'));
  });
  router.post('/:id/send', authenticate, gate, (req, res) => {
    const id = rowId(req, res); if (!id) return;
    void answer(res, () => service.send(viewerOf(req), id));
  });
  router.post('/:id/reopen', authenticate, gate, (req, res) => {
    const id = rowId(req, res); if (!id) return;
    void answer(res, () => service.reopen(viewerOf(req), id, req.body?.reason));
  });

  return router;
}
