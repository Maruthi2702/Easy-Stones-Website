import { validateScalarRequest, scalarQuery, scalarParams } from '../server/scalarRequest.ts';
import type { Loose } from '../types/records.ts';
import type { RequestHandler, Request, Response, NextFunction } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import * as data from '../db/customers/index.ts';
import { newId } from '../db/ids.ts';
import { canAddCustomer, canDeleteCustomers, canEditCustomers, canImportCustomers } from '../utils/customerAccess.ts';
import { checkSheet } from '../utils/spsSheet.ts';
import { planSpsImport, blockersFor, switchesNeeded } from '../utils/spsImportPlan.ts';
import { freezePlan, startRunWork, retryFailed, undoRun } from '../services/spsImportRunner.ts';
import { adoptStaged } from '../services/stagedUploads.ts';

/**
 * The new SPS customer import (step 5 of the "SPS Import Redesign" artifact).
 * Everything is under /api/customers/sps-import/runs:
 *
 *   POST   /runs                 file (+ mapping)      new draft; the file check runs first, a bad file creates nothing
 *   GET    /runs                                       Import history
 *   GET    /runs/current                               my unfinished draft, or the one running now
 *   GET    /runs/:id                                   status, progress, results, the after-import check
 *   POST   /runs/:id/plan        { mapping, repAliases, branchAliases, answers }  save answers, return the plan
 *   POST   /runs/:id/start                             freeze the plan and write it in the background
 *   POST   /runs/:id/retry                             re-run only what failed
 *   POST   /runs/:id/undo                              put it all back (Import + Delete)
 *   DELETE /runs/:id                                   throw away a draft
 *   GET    /runs/:id/report.csv                        every SPS row and what happened to it
 *   GET    /runs/:id/items?result=&page=&limit=       the customers of a run — added, updated (with what changed), … — a page at a time
 *   GET    /runs/:id/customers?outcome=added|updated   customer ids, for the Customer List filter
 *
 * Needs Import (with View). Connecting an existing customer also needs Edit,
 * bringing a deleted one back needs Add, Undo needs Delete — checked at Start
 * and Undo against what the plan really holds, whatever the screen showed.
 * The server re-plans from the file it saved; nothing the browser sends picks
 * which customer gets written.
 */
export default function createCustomerSpsImportRouter({ authenticate, uploadMemory, readSheet, resolveMapping, buildReference, rememberAliases, fields }: { authenticate: RequestHandler; uploadMemory: import('multer').Multer; readSheet: (buffer: Buffer) => Promise<{ headers: string[]; rows: Loose[]; parse?: Loose }>; resolveMapping: typeof import('../utils/customerImport.ts').resolveImportMapping; buildReference: (options: Loose) => Promise<Loose>; rememberAliases: (aliases: { repAliases?: Loose; branchAliases?: Loose; repIds: ReadonlySet<string>; branches: string[]; by?: string }) => Promise<unknown>; fields: string[] }) {
  const router = express.Router();
  const BASE = '/sps-import/runs';

  const mayImport = (req: Request, res: Response, next: NextFunction) => (
    canImportCustomers(req.user) ? next() : res.status(403).json({ message: 'Your role can’t import customers.' })
  );
  const who = (req: Request) => req.user?.username || req.user?.name || '';
  const json = (value: unknown) => { try { return value ? JSON.parse(value as string) : {}; } catch { return {}; } };
  const bad = (res: Response, code: number, message: string, extra: Loose = {}) => res.status(code).json({ message, ...extra });
  const ownerOf = (run: Loose) => run.createdBy || 'someone';

  const summary = (run: Loose) => ({
    id: String(run._id),
    fileName: run.fileName,
    status: run.status,
    createdBy: run.createdBy,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    rowsRead: run.rowsRead,
    total: run.total,
    done: run.done,
    results: run.results || {},
    planCounts: run.planCounts || {},
    answered: Object.keys(run.answers || {}).length,
    verify: run.verify || null,
    error: run.error || '',
    undoneAt: run.undoneAt,
    undoneBy: run.undoneBy
  });

  /** The plan for a run, read fresh from its saved file and the database as it is now. */
  const computePlan = async (run: Loose, { finalize = false }: Loose = {}) => {
    const file = await data.spsGetRunFile(String(run._id));
    if (!file) throw new Error('This import has already started, so it has no file to plan from.');
    const { headers, rows, parse } = await readSheet(file);
    const mapping = resolveMapping(headers, run.mapping || {});
    const fileCheck = checkSheet({ rows, mapping, parse });
    if (!fileCheck.ok) return { fileCheck, headers, mapping };
    const ref = await buildReference({ repAliases: run.repAliases || {}, branchAliases: run.branchAliases || {} });
    const customers = await data.customersForPlan('company contactName email phone address quickNote salesRep salesRepName location sps');
    const deleted = await data.spsDeletedBackups();
    const plan = planSpsImport({
      rows, mapping, customers, deleted,
      branchByKey: ref.reference.branchByKey, repByKey: ref.reference.repByKey,
      answers: run.answers || {}, finalize
    });
    return {
      fileCheck, headers, mapping, plan, ref,
      reps: [...ref.repById].map(([id, r]) => ({ _id: id, name: r.salesRepName })).sort((a, b) => a.name.localeCompare(b.name)),
      branches: ref.branches
    };
  };

  const rowsFor = (plan: Loose) => {
    const pick = <T>(action: string, shape: (outcome: Loose) => T) => plan.outcomes.filter((o: Loose) => o.action === action).map(shape);
    const common = (o: Loose) => ({ key: o.key, rowNumber: o.rowNumber, name: o.name, city: o.city, warnings: o.warnings });
    return {
      decision: pick('decision', (o: Loose) => ({ ...common(o), matches: o.matches, sheet: o.sheet })),
      deleted: pick('deleted', (o: Loose) => ({ ...common(o), deleted: o.deleted })),
      new: pick('new', (o: Loose) => ({ ...common(o), branch: o.create.location || '', rep: o.create.salesRepName || '' })),
      update: [
        ...pick('update', (o: Loose) => ({ ...common(o), customerLabel: o.customerLabel, connect: o.connect, changes: o.changes })),
        ...pick('restore', (o: Loose) => ({ ...common(o), customerLabel: o.customerLabel, restore: true, changes: o.changes, deleted: o.deleted }))
      ],
      keptDeleted: pick('keptDeleted', (o: Loose) => ({ ...common(o), deleted: o.deleted })),
      unchanged: pick('unchanged', (o: Loose) => ({ key: o.key, rowNumber: o.rowNumber, name: o.name, city: o.city }))
    };
  };

  // ── drafts ────────────────────────────────────────────────────────────────
  router.post(`${BASE}`, authenticate, mayImport, adoptStaged('customer-import', uploadMemory.single('file')), async (req, res) => {
    if (!req.file) return bad(res, 400, 'No file uploaded');
    try {
      const { headers, rows, parse } = await readSheet(req.file!.buffer);
      const mapping = resolveMapping(headers, json(req.body.mapping));
      const fileCheck = checkSheet({ rows, mapping, parse });
      if (!fileCheck.ok) {
        return bad(res, 422, `${fileCheck.blocking.map((b) => b.message).join(' ')} Nothing has been imported.`, { fileCheck });
      }
      const fingerprint = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const run = await data.spsCreateRun({
        id: newId(), fileName: req.file.originalname || 'SPS export', fingerprint, file: req.file.buffer,
        createdBy: who(req), createdById: req.userId || '', mapping: json(req.body.mapping), fileCheck, rowsRead: rows.length
      });
      res.json({ run: summary(run), fileCheck, headers, mapping, fields });
    } catch (err) {
      console.error('SPS import upload error:', err);
      bad(res, 400, `Could not read the file: ${(err as Error).message}`);
    }
  });

  router.get(`${BASE}/current`, authenticate, mayImport, async (req, res) => {
    const { running, draft } = await data.spsCurrentRuns(who(req));
    res.json({ running: running ? summary(running) : null, draft: draft ? summary(draft) : null });
  });

  router.get(`${BASE}`, authenticate, mayImport, async (req, res) => {
    const runs = await data.spsRunHistory();
    res.json({ runs: runs.map(summary) });
  });

  router.get(`${BASE}/:id`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    const run = await data.spsGetRun(requestParams.id);
    if (!run) return bad(res, 404, 'No such import.');
    const failed = await data.spsFailedItems(String(run._id));
    res.json({ run: summary(run), failed });
  });

  router.delete(`${BASE}/:id`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    if (!(await data.spsDeleteDraft(requestParams.id))) return bad(res, 404, 'No such draft import.');
    res.json({ ok: true });
  });

  // ── plan: save the answers, return what the import would do ───────────────
  router.post(`${BASE}/:id/plan`, authenticate, mayImport, express.json({ limit: '5mb' }), validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    try {
      const set: Loose = {};
      for (const f of ['mapping', 'repAliases', 'branchAliases', 'answers']) {
        if (req.body?.[f] && typeof req.body[f] === 'object') set[f] = req.body[f];
      }
      const fresh = await data.spsSaveRunAnswers(requestParams.id, set);
      if (!fresh) return bad(res, 404, 'No such draft import — it may have started or been discarded.');
      const out = await computePlan(fresh);
      if (!out.plan) return bad(res, 422, out.fileCheck.blocking.map((b) => b.message).join(' '), { fileCheck: out.fileCheck });
      const { plan } = out;
      res.json({
        run: summary(fresh),
        fileCheck: out.fileCheck, headers: out.headers, mapping: out.mapping, fields,
        reps: out.reps, branches: out.branches,
        counts: plan.counts, rowsRead: plan.rowsRead, distinct: plan.distinct, skipped: plan.skipped, adds: plan.adds,
        unresolvedReps: plan.unresolvedReps, unresolvedBranches: plan.unresolvedBranches,
        blockers: blockersFor(plan),
        needs: switchesNeeded(plan),
        rows: rowsFor(plan)
      });
    } catch (err) {
      console.error('SPS import plan error:', err);
      bad(res, 400, `Could not plan the import: ${(err as Error).message}`);
    }
  });

  // ── start ─────────────────────────────────────────────────────────────────
  router.post(`${BASE}/:id/start`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    try {
      const busy = await data.spsFindRunning();
      if (busy) {
        return bad(res, 409, `${ownerOf(busy)} is importing right now (${busy.done} of ${busy.total}). Try again when it’s finished.`);
      }
      const run = await data.spsFindDraft(requestParams.id);
      if (!run) return bad(res, 404, 'No such draft import — it may have started already.');
      const out = await computePlan(run, { finalize: true });
      if (!out.plan) return bad(res, 422, out.fileCheck.blocking.map((b) => b.message).join(' '), { fileCheck: out.fileCheck });

      const blockers = blockersFor(out.plan);
      if (blockers.length) return bad(res, 422, blockers.join(' '), { blockers });
      const needs = switchesNeeded(out.plan);
      if (needs.edit && !canEditCustomers(req.user)) return bad(res, 403, 'Some customers here connect to existing ones, which needs the Edit customer switch.');
      if (needs.add && !canAddCustomer(req.user)) return bad(res, 403, 'Bringing back a deleted customer needs the Add customer switch.');

      // Claim the run before anything else so two Starts can't both go.
      const claimed = await data.spsClaimRun(String(run._id), { status: 'running', createdBy: run.createdBy || who(req), createdById: run.createdById || req.userId || '' });
      if (!claimed) return bad(res, 409, 'This import has already started.');

      await freezePlan(run, out.plan, who(req));
      await rememberAliases({ repAliases: run.repAliases || {}, branchAliases: run.branchAliases || {}, repIds: new Set(out.reps.map((r) => r._id)), branches: out.branches, by: who(req) });
      req.app.get('io')?.emit('customer_update');
      await startRunWork(run._id, req.app.get('io'));
      res.json({ run: summary((await data.spsGetRun(String(run._id)))!) });
    } catch (err) {
      console.error('SPS import start error:', err);
      bad(res, 500, `Could not start the import: ${(err as Error).message}`);
    }
  });

  router.post(`${BASE}/:id/retry`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    const run = await data.spsFindFinished(requestParams.id);
    if (!run) return bad(res, 404, 'Nothing to retry.');
    const n = await retryFailed(run._id);
    res.json({ retrying: n });
  });

  router.post(`${BASE}/:id/undo`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    if (!canDeleteCustomers(req.user)) return bad(res, 403, 'Undoing an import needs the Delete customer switch.');
    const run = await data.spsFindFinished(requestParams.id);
    if (!run) return bad(res, 404, 'This import can’t be undone (it isn’t finished, or already was).');
    try {
      const out = await undoRun(run._id, who(req));
      req.app.get('io')?.emit('customer_update');
      res.json(out);
    } catch (err) {
      console.error('SPS import undo error:', err);
      bad(res, 500, `Could not undo the import: ${(err as Error).message}`);
    }
  });

  // ── report and the Customer List's filter ─────────────────────────────────
  const csvCell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  router.get(`${BASE}/:id/report.csv`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    const run = await data.spsGetRun(requestParams.id);
    if (!run) return bad(res, 404, 'No such import.');
    const items = await data.spsReportItems(String(run._id));
    const lines = [['Row', 'SPS customer', 'What happened', 'Easy Stones customer id', 'Changes', 'Note'].map(csvCell).join(',')];
    const words: Record<string, string> = { added: 'Added', updated: 'Updated', unchanged: 'No changes', restored: 'Brought back', keptDeleted: 'Kept deleted', failed: 'Failed' };
    for (const i of items) {
      lines.push([
        i.rowNumber, i.name, words[i.result] || (i.state === 'pending' ? 'Waiting' : i.result),
        i.createdId || i.customerId,
        (i.changes || []).map((c: Loose) => `${c.field}: ${c.from || '—'} → ${c.to}`).join('; '),
        [i.reason, ...(i.warnings || [])].filter(Boolean).join('; ')
      ].map(csvCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sps-import-${String(run._id).slice(-6)}.csv"`);
    res.send(`\ufeff${lines.join('\r\n')}`);
  });

  const RESULTS = ['added', 'updated', 'restored', 'keptDeleted', 'unchanged', 'failed'];
  router.get(`${BASE}/:id/items`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
  const requestQuery = scalarQuery(req);
    const run = await data.spsGetRun(requestParams.id);
    if (!run) return bad(res, 404, 'No such import.');
    const result = String(requestQuery.result || '');
    if (result && !RESULTS.includes(result)) return bad(res, 400, 'Unknown result.');
    const limit = Math.min(100, Math.max(1, Number(requestQuery.limit) || 50));
    const page = Math.max(1, Number(requestQuery.page) || 1);
    const { total, items } = await data.spsItemsPage(String(run._id), result, page, limit);
    res.json({
      total,
      items: items.map((i) => ({
        rowNumber: i.rowNumber, name: i.name, result: i.result, reason: i.reason || '',
        customerId: i.createdId || i.customerId || '', connect: !!i.connect,
        changes: (i.changes || []).map((c: Loose) => ({ field: c.field, from: c.from, to: c.to instanceof Object ? '' : String(c.to) })),
        warnings: i.warnings || [],
        added: i.create ? { city: i.create.address?.city || '', branch: i.create.location || '', rep: i.create.salesRepName || '' } : null
      }))
    });
  });

  router.get(`${BASE}/:id/customers`, authenticate, mayImport, validateScalarRequest, async (req, res) => {
  const requestQuery = scalarQuery(req);
  const requestParams = scalarParams(req);
    const results = requestQuery.outcome === 'added' ? ['added', 'restored'] : requestQuery.outcome === 'updated' ? ['updated'] : ['added', 'restored', 'updated'];
    const items = await data.spsCustomerIdsOf(requestParams.id, results);
    res.json({ ids: items.map((i) => i.createdId || i.customerId).filter(Boolean) });
  });

  return router;
}
