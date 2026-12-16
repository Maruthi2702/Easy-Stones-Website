/**
 * Comments on a visit (2026-12-16, rules in src/utils/visitComments.ts). Postgres only — new since the cutover, no MongoDB copy.
 *
 * One row per comment, oldest first. The author's name and "Branch · Role" are saved as they were when the comment was written,
 * so a rename or promotion later doesn't rewrite history. A removed comment keeps its row (`removed_at`, who removed it) and is
 * never sent to a screen. Rows go with their visit (cascade). `legacy` marks the comments made from the old Manager comment /
 * Headquarters comment boxes (migration 0052): they have no author and no real time.
 */
import { pgTable, text, index } from 'drizzle-orm/pg-core';
import { moment, idFormat, oneOf, objectId } from './columns.ts';
import { visits } from './customers.ts';
import { users } from './reference.ts';

export const visitComments = pgTable('visit_comments', {
  id: objectId('id').primaryKey(),
  visitId: objectId('visit_id').notNull().references(() => visits.id, { onDelete: 'cascade' }),
  authorId: objectId('author_id').references(() => users.id, { onDelete: 'set null' }),
  authorName: text('author_name').notNull(),
  /** "Seattle · Manager" as it was, or "Earlier comment · name not recorded". */
  authorRole: text('author_role').notNull().default(''),
  body: text('body').notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
  editedAt: moment('edited_at'),
  removedAt: moment('removed_at'),
  removedById: objectId('removed_by_id').references(() => users.id, { onDelete: 'set null' }),
  removedByName: text('removed_by_name').notNull().default(''),
  /** '' for a comment written here; 'manager' / 'headquarters' for one made from an old box. */
  legacy: text('legacy').notNull().default('')
}, t => [
  idFormat('visit_comments'),
  oneOf('visit_comments', 'legacy', ['', 'manager', 'headquarters']),
  index('visit_comments_visit_idx').on(t.visitId, t.createdAt)
]);
