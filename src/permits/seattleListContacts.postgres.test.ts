import type { Loose } from '../types/records.ts';
// Seattle on Postgres (how permits run in production), with its portal pages refused by the city's bot check: the dataset's own
// contractor company is saved on permits whose page was never read, so the state registry can find a phone by name - and a licence
// read on an earlier pull is never replaced by the company alone. Runs without MongoDB.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { asc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { createPermitSync } from './sync.ts';

let client: PGlite;
let db: Db;
let sync: ReturnType<typeof createPermitSync>;
let clock: Date;
let rows: Loose[];
let portal: 'blocked' | 'open';

const row = (n: string, company?: string) => ({
  permitnum: n, permitclass: 'Single Family/Duplex', permittypedesc: 'New', issueddate: '2026-12-18T00:00:00.000', statuscurrent: 'Issued',
  originaladdress1: `${n} MAIN ST`, originalzip: '98101', estprojectcost: '500000', ...(company && { contractorcompanyname: company })
});

const fakeSeattle = {
  issuedSince: async () => ({ rows, pages: 1, total: rows.length }),
  details: async (n: string) => {
    if (portal === 'blocked') throw new Error(`Seattle’s page for ${n} answered 403`);
    return { license: 'ACMEBL*123XY' };
  }
};

const contactsOf = async (permitNumber: string) => {
  const [p] = await db.select().from(schema.permits).where(eq(schema.permits.permitNumber, permitNumber));
  return db.select().from(schema.permitContacts).where(eq(schema.permitContacts.permitId, p.id)).orderBy(asc(schema.permitContacts.position));
};

beforeAll(async () => {
  process.env.DB_PERMITS = 'postgres';
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  sync = createPermitSync({ seattle: fakeSeattle, log: { log() {}, error() {}, warn() {} }, now: () => clock });
}, 60_000);

afterAll(async () => { useAppDbForTests(null); delete process.env.DB_PERMITS; await client.close(); });

beforeEach(async () => {
  await db.execute(sql`TRUNCATE permit_contacts, permits, permit_runs, permit_checks CASCADE`);
  clock = new Date('2026-12-19T13:00:00Z');
  portal = 'blocked';
  rows = [row('7000001-CN', 'ACME BUILDERS'), row('7000002-CN'), ...Array.from({ length: 8 }, (_, i) => row(`700001${i}-CN`, 'ACME BUILDERS'))];
});

describe('Seattle with its portal pages refused, on Postgres', () => {
  it('saves the dataset’s contractor company, with no licence, on a permit whose page was never read', async () => {
    expect(await sync.runSource('seattle', { kind: 'daily' })).toMatchObject({ ok: true, leads: 10, added: 10, detailErrors: 10 });
    expect(await contactsOf('7000001-CN')).toMatchObject([{ kind: 'contractor', role: 'Contractor', company: 'ACME BUILDERS', license: null }]);
  });

  it('saves no contact when the dataset names no company', async () => {
    await sync.runSource('seattle', { kind: 'daily' });
    expect(await contactsOf('7000002-CN')).toEqual([]);
  });

  it('keeps a licence read on an earlier pull when the page is refused later', async () => {
    portal = 'open';
    await sync.runSource('seattle', { kind: 'daily' });
    portal = 'blocked';
    clock = new Date('2026-12-28T13:00:00Z'); // past the 7 days a read stays fresh, so the page is asked for again
    expect(await sync.runSource('seattle', { kind: 'daily' })).toMatchObject({ ok: true, detailErrors: 10 });
    expect(await contactsOf('7000001-CN')).toMatchObject([{ kind: 'contractor', company: 'ACME BUILDERS', license: 'ACMEBL*123XY' }]);
  });
});
