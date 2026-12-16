import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import * as customerData from '../db/customers/index.ts';
import * as staffData from '../db/staff/index.ts';
import * as commentData from '../db/visitComments/index.ts';
import type { StoredComment } from '../db/visitComments/index.ts';
import { areaOn } from '../db/appDb.ts';
import { newId } from '../db/ids.ts';
import { visiblePeopleOfRequest } from '../services/teamDirectory.ts';
import { cleanCommentText, roleStamp, canSeeVisitComments, canCommentOnVisit, canEditComment, canDeleteComment } from '../utils/visitComments.ts';
import type { VisitComment } from '../utils/visitComments.ts';
import type { Loose } from '../types/records.ts';

/**
 * Comments on a visit (src/utils/visitComments.ts has every rule; the table is src/db/schema/visitComments.ts).
 *
 *   GET    /api/customers/:customerId/visits/:visitId/comments              → { comments, canComment, as }
 *   POST   /api/customers/:customerId/visits/:visitId/comments  { _id?, text }  → 201 { comment } (200 + alreadySaved on a repeat)
 *   PATCH  /api/customers/:customerId/visits/:visitId/comments/:commentId  { text } → { comment }
 *   DELETE /api/customers/:customerId/visits/:visitId/comments/:commentId   → { ok: true }
 *   POST   /api/customers/visit-comments/counts  { visitIds }  → { counts: { [visitId]: n } }   (the lists' comment count)
 *
 * Anyone who can see the visit reads its thread; writing also needs the `comment_on_visits` switch. A visit the person can't see
 * answers 404, never "not allowed", so a screen can't tell it from one that isn't there. Each comment goes out with what THIS
 * viewer may do with it (`canEdit`, `canDelete`); the screens read those, not the rules. The author's name and "Branch · Role"
 * are stamped when the comment is written. Postgres only: on a MongoDB-backed copy the routes answer 503.
 */
type StaffRequest = Request & { user?: Loose; userId?: string; authType?: string; authUserDoc?: Loose };

const MAX_IDS = 500;
const HEX = /^[0-9a-f]{24}$/i;

const viewerOf = (req: StaffRequest) => ({ id: String(req.userId || ''), permissions: req.user?.permissions });

/** What a screen needs of a stored comment, plus what this viewer may do with it. */
const viewOf = (viewer: Loose, c: StoredComment): VisitComment => ({
  id: c.id, visitId: c.visitId, authorId: c.authorId, authorName: c.authorName, authorRole: c.authorRole, text: c.text,
  createdAt: c.createdAt, editedAt: c.editedAt, legacy: c.legacy,
  canEdit: canEditComment(viewer, c), canDelete: canDeleteComment(viewer, c)
});

/** The name and "Branch · Role" a new comment is stamped with. */
async function authorOf(req: StaffRequest) {
  const doc: Loose = req.authUserDoc || {};
  const name = String(req.user?.displayName || doc.displayName || doc.username || '').trim() || 'Unknown';
  let roleLabel = '';
  try {
    const role = await staffData.roleDocFor({ name: String(req.user?.role || doc.role || '') });
    roleLabel = String(role?.displayName || role?.name || '');
  } catch { /* the stamp is a courtesy: a failed role read leaves it as the branch alone */ }
  return { id: String(req.userId || ''), name, role: roleStamp(doc.location, roleLabel) };
}

/**
 * A cached older app still sends the two old boxes (managerComment / headquartersComment) with a visit's save. On Postgres they are
 * no longer written to the visit: a box that CHANGED (and isn't empty) becomes an ordinary comment by the person who sent it, so
 * nothing they typed is lost and nothing is anonymous. A box sent back unchanged is ignored. Never throws — the visit is already saved.
 */
export async function saveOldBoxComments(
  req: Request, visitId: string, boxes: { managerComment?: unknown; headquartersComment?: unknown },
  before: { managerComment?: unknown; headquartersComment?: unknown } = {}
): Promise<number> {
  let saved = 0;
  try {
    const author = await authorOf(req as StaffRequest);
    for (const key of ['managerComment', 'headquartersComment'] as const) {
      const sent = boxes[key];
      if (typeof sent !== 'string' || sent.trim() === String(before[key] ?? '').trim()) continue;
      const text = cleanCommentText(sent);
      if (!text.ok) continue;
      const result = await commentData.addComment({ id: newId(), visitId, author, text: text.text });
      if ('comment' in result) saved += 1;
    }
  } catch (error) {
    console.error('Saving the old comment boxes as comments failed:', error);
  }
  return saved;
}

export default function createVisitCommentsRouter({ authenticate, requireSalesPage }: { authenticate: RequestHandler; requireSalesPage: RequestHandler }) {
  const router = Router();
  const off = () => areaOn('customers') !== 'postgres';

  /** The visit, if it exists and the person can see it; else sends the 404 itself and returns null. */
  const visitFor = async (req: StaffRequest, res: import('express').Response) => {
    const customerId = String(req.params.customerId), visitId = String(req.params.visitId);
    const visit = HEX.test(customerId) && HEX.test(visitId) ? await customerData.savedVisit(customerId, visitId) : null;
    const visible = await visiblePeopleOfRequest(req);
    if (!visit || !canSeeVisitComments(visible, visit)) {
      res.status(404).json({ message: 'Visit not found.' });
      return null;
    }
    return { visit, visible, customerId, visitId };
  };

  const announce = (req: StaffRequest, customerId: string, visitId: string) =>
    req.app.get('io')?.emit('customer_update', { kind: 'visit', customerId, visitId });

  const base = '/:customerId/visits/:visitId/comments';
  const gate = [authenticate, requireSalesPage];

  router.get(base, ...gate, async (req: StaffRequest, res) => {
    try {
      if (off()) return res.status(503).json({ message: 'Comments need the new database.' });
      const found = await visitFor(req, res);
      if (!found) return;
      const viewer = viewerOf(req);
      const comments = (await commentData.commentsOf(found.visitId)).map((c) => viewOf(viewer, c));
      const canComment = canCommentOnVisit(viewer, found.visible, found.visit);
      // Who a new comment would be signed as — the composer says "Commenting as Krish · Atlanta · Director".
      const as = canComment ? (({ name, role }) => ({ name, role }))(await authorOf(req)) : null;
      res.json({ comments, canComment, as });
    } catch (error) {
      console.error('Read visit comments failed:', error);
      res.status(500).json({ message: 'Could not load the comments.' });
    }
  });

  router.post(base, ...gate, async (req: StaffRequest, res) => {
    try {
      if (off()) return res.status(503).json({ message: 'Comments need the new database.' });
      const found = await visitFor(req, res);
      if (!found) return;
      const viewer = viewerOf(req);
      if (!canCommentOnVisit(viewer, found.visible, found.visit)) {
        return res.status(403).json({ message: "You don't have permission to comment on visits. Ask an admin to turn on Comment under Users & Roles → Visits." });
      }
      const text = cleanCommentText(req.body?.text);
      if (!text.ok) return res.status(400).json({ message: text.message });
      // The screen's own id, so a repeat of this request (a lost answer) can be told from a new comment.
      const sentId = String(req.body?._id || '');
      if (sentId && !HEX.test(sentId)) return res.status(400).json({ message: 'Comment id is not valid.' });
      const saved = await commentData.addComment({
        id: sentId ? sentId.toLowerCase() : newId(), visitId: found.visitId, author: await authorOf(req), text: text.text
      });
      if ('conflict' in saved) return res.status(409).json({ message: 'That comment id is already used.' });
      const comment = viewOf(viewer, saved.comment);
      if (saved.alreadySaved) return res.status(200).json({ comment, alreadySaved: true });
      announce(req, found.customerId, found.visitId);
      res.status(201).json({ comment });
    } catch (error) {
      console.error('Add visit comment failed:', error);
      if (!res.headersSent) res.status(500).json({ message: 'Could not post the comment.' });
    }
  });

  router.patch(`${base}/:commentId`, ...gate, async (req: StaffRequest, res) => {
    try {
      if (off()) return res.status(503).json({ message: 'Comments need the new database.' });
      const found = await visitFor(req, res);
      if (!found) return;
      const viewer = viewerOf(req);
      const existing = await commentData.commentOf(found.visitId, String(req.params.commentId));
      if (!existing || existing.removedAt) return res.status(404).json({ message: 'Comment not found.' });
      if (!canEditComment(viewer, existing)) return res.status(403).json({ message: 'You can only edit your own comments.' });
      const text = cleanCommentText(req.body?.text);
      if (!text.ok) return res.status(400).json({ message: text.message });
      const saved = text.text === existing.text ? existing : await commentData.editComment(found.visitId, existing.id, text.text);
      if (!saved) return res.status(404).json({ message: 'Comment not found.' });
      if (saved !== existing) announce(req, found.customerId, found.visitId);
      res.json({ comment: viewOf(viewer, saved) });
    } catch (error) {
      console.error('Edit visit comment failed:', error);
      if (!res.headersSent) res.status(500).json({ message: 'Could not save the comment.' });
    }
  });

  router.delete(`${base}/:commentId`, ...gate, async (req: StaffRequest, res) => {
    try {
      if (off()) return res.status(503).json({ message: 'Comments need the new database.' });
      const found = await visitFor(req, res);
      if (!found) return;
      const viewer = viewerOf(req);
      const existing = await commentData.commentOf(found.visitId, String(req.params.commentId));
      if (!existing || existing.removedAt) return res.status(404).json({ message: 'Comment not found.' });
      if (!canDeleteComment(viewer, existing)) return res.status(403).json({ message: 'You can only delete your own comments.' });
      const author = await authorOf(req);
      await commentData.removeComment(found.visitId, existing.id, { id: author.id, name: author.name });
      announce(req, found.customerId, found.visitId);
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete visit comment failed:', error);
      if (!res.headersSent) res.status(500).json({ message: 'Could not delete the comment.' });
    }
  });

  return router;
}

/**
 * The lists' comment counts: `POST /api/customers/visit-comments/counts { visitIds }` → `{ counts }`. Only visits the caller can see are
 * counted (a visit logged by someone outside their view is simply absent), and a visit with no comments isn't listed.
 */
export function createVisitCommentCountsRouter({ authenticate, requireSalesPage }: { authenticate: RequestHandler; requireSalesPage: RequestHandler }) {
  const router = Router();
  router.post('/counts', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      if (areaOn('customers') !== 'postgres') return res.json({ counts: {} });
      const ids = Array.isArray(req.body?.visitIds) ? (req.body.visitIds as unknown[]).filter((x): x is string => typeof x === 'string') : [];
      if (ids.length > MAX_IDS) return res.status(400).json({ message: `Ask for at most ${MAX_IDS} at a time.` });
      const visible = await visiblePeopleOfRequest(req);
      const counts: Record<string, number> = {};
      for (const row of await commentData.countsFor(ids)) {
        if (canSeeVisitComments(visible, { createdBy: row.createdBy })) counts[row.visitId] = row.count;
      }
      res.json({ counts });
    } catch (error) {
      console.error('Visit comment counts failed:', error);
      res.status(500).json({ message: 'Could not load the comment counts.' });
    }
  });
  return router;
}
