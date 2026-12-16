// Deleting a customer saves it whole and Undo puts it back (src/db/customers/writes/customerRemoval.postgres.ts). The comments on its
// visits are part of "whole": they go with the visits and must come back with them, each as it was.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { visitComments } from '../schema/visitComments.ts';
import { customers, visits } from '../schema/customers.ts';
import { snapshotCustomer, restoreCustomer, type CustomerSnapshot } from '../customers/writes/merge.postgres.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CUSTOMER = hex(1), VISIT = hex(10), WRITER = hex(51), GONE = hex(52);

describe('comments on a deleted customer\'s visits', () => {
  let client: PGlite, db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    // The customer's branch, the staff and so on aren't what is tested, so links to them are switched off for the setup.
    await client.exec(`SET session_replication_role = replica;
      INSERT INTO customers (id, company, contact_name, email, location_id) VALUES ('${CUSTOMER}', 'Acme Stone', 'Pat', 'pat@acme.test', '${hex(2)}');
      INSERT INTO visits (id, customer_id, position, visit_date, created_at, manager_comment, headquarters_comment) VALUES ('${VISIT}', '${CUSTOMER}', 1, '2026-12-15', '2026-12-15 09:00:00', '', '');
      INSERT INTO visit_comments (id, visit_id, author_id, author_name, author_role, body, created_at, edited_at, legacy) VALUES
        ('${hex(100)}', '${VISIT}', NULL, 'Manager', 'Earlier comment · name not recorded', 'old box', 'epoch', NULL, 'manager'),
        ('${hex(101)}', '${VISIT}', '${WRITER}', 'Maria Lopez', 'Seattle · Manager', 'Fixed the price', '2026-12-15 10:00:00', '2026-12-15 10:05:00', ''),
        ('${hex(102)}', '${VISIT}', '${GONE}', 'Dan Reyes', 'Atlanta · Director', 'by someone since removed', '2026-12-15 11:00:00', NULL, '');
      INSERT INTO users (id, username, display_name, password_hash) VALUES ('${WRITER}', 'maria', 'Maria Lopez', 'x');
      SET session_replication_role = origin;`);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('takes the comments into the saved copy and puts them back with the visit', async () => {
    const saved = JSON.parse(JSON.stringify(await snapshotCustomer(db, CUSTOMER))) as CustomerSnapshot;
    expect(saved.visitComments?.map((c) => c.body)).toEqual(['old box', 'Fixed the price', 'by someone since removed']);

    await client.exec(`SET session_replication_role = replica; DELETE FROM visit_comments; DELETE FROM visits; DELETE FROM customers;`);
    expect(await db.select().from(visitComments)).toHaveLength(0);

    await restoreCustomer(db, saved);
    expect((await db.select().from(customers).where(eq(customers.id, CUSTOMER))).length).toBe(1);
    expect((await db.select().from(visits).where(eq(visits.id, VISIT))).length).toBe(1);
    const back = (await db.select().from(visitComments).orderBy(visitComments.id));
    expect(back.map((c) => [c.body, c.authorName, c.legacy])).toEqual([
      ['old box', 'Manager', 'manager'], ['Fixed the price', 'Maria Lopez', ''], ['by someone since removed', 'Dan Reyes', '']
    ]);
    expect(back[1].createdAt).toBeInstanceOf(Date);
    expect(back[1].editedAt).toBeInstanceOf(Date);
    expect(back[1].authorId).toBe(WRITER);
  });

  it('puts back a copy saved before comments existed without trouble', async () => {
    const saved = JSON.parse(JSON.stringify(await snapshotCustomer(db, CUSTOMER))) as CustomerSnapshot;
    delete saved.visitComments;
    await expect(restoreCustomer(db, saved)).resolves.toBeUndefined();
  });
});
