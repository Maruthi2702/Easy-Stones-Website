import type { Loose } from '../types/records.ts';
// Seattle's portal pages sit behind a Cloudflare bot check (2026-12-19): every page answers 403 to a script. The page only adds the
// contractor's licence, so a pull saves the permits without it instead of saving none - and stops asking after a few refusals.
// (Other sources keep the old rule: if no detail page opens, something is wrong and nothing is saved - router.test.ts.)
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createPermitSync } from './sync.ts';
import { Permit, PermitRun, PermitCheck } from './models.ts';

let rs: MongoMemoryReplSet;
let sync: ReturnType<typeof createPermitSync>;
let clock: Date;
let rows: Loose[];
let detailCalls = 0;
let portal: 'blocked' | 'open';
const warnings: string[] = [];

const row = (n: string, day: string) => ({
  permitnum: n, permitclass: 'Single Family/Duplex', permittypedesc: 'New', issueddate: `${day}T00:00:00.000`, statuscurrent: 'Issued',
  originaladdress1: `${n} MAIN ST`, originalzip: '98101', estprojectcost: '500000', contractorcompanyname: 'ACME BUILDERS'
});

const fakeSeattle = {
  issuedSince: async () => ({ rows, pages: 1, total: rows.length }),
  details: async (n: string) => {
    detailCalls++;
    if (portal === 'blocked') throw new Error(`Seattle’s page for ${n} answered 403`);
    return { license: 'ACMEBL*123XY' };
  }
};

beforeAll(async () => {
  rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(rs.getUri());
  await Promise.all([Permit.init(), PermitRun.init(), PermitCheck.init()]);
  sync = createPermitSync({
    seattle: fakeSeattle, log: { log() {}, error() {}, warn: (m: string) => { warnings.push(m); } }, now: () => clock
  });
}, 180000);

afterAll(async () => {
  await mongoose.disconnect();
  await rs?.stop();
});

beforeEach(async () => {
  await Promise.all([Permit.deleteMany({}), PermitRun.deleteMany({}), PermitCheck.deleteMany({})]);
  clock = new Date('2026-12-19T13:00:00Z');
  portal = 'blocked';
  detailCalls = 0;
  warnings.length = 0;
  rows = Array.from({ length: 40 }, (_, i) => row(`70000${String(i).padStart(2, '0')}-CN`, '2026-12-18'));
});

describe('Seattle with its portal pages refused', () => {
  it('saves every permit without its licence instead of failing the pull', async () => {
    const out = await sync.runSource('seattle', { kind: 'daily' });
    expect(out).toMatchObject({ ok: true, leads: 40, added: 40, detailErrors: 40 });
    expect(await Permit.countDocuments({ source: 'seattle' })).toBe(40);
    expect((await Permit.findOne({ source: 'seattle' }).lean().orFail()).detailsAt).toBeNull();
    expect(warnings.some((w) => /saved the permits without them/.test(w))).toBe(true);
  });

  it('stops asking the portal after a few refusals', async () => {
    await sync.runSource('seattle', { kind: 'daily' });
    // Two pages are in flight at once, so a few more than the limit may have been asked, but never the whole 40.
    expect(detailCalls).toBeLessThan(10);
  });

  it('reads the details once the portal opens again, and keeps them', async () => {
    await sync.runSource('seattle', { kind: 'daily' });
    portal = 'open';
    const again = await sync.runSource('seattle', { kind: 'daily' });
    expect(again).toMatchObject({ ok: true, detailErrors: 0 });
    const p = await Permit.findOne({ source: 'seattle' }).lean().orFail();
    expect(p.detailsAt).toBeTruthy();
    expect(JSON.stringify(p.contacts)).toContain('ACMEBL*123XY');
  });

  it('saves the dataset\'s contractor company when the page is refused, so the registry can look it up by name', async () => {
    rows[1] = { ...rows[1], contractorcompanyname: undefined };
    await sync.runSource('seattle', { kind: 'daily' });
    const named = await Permit.findOne({ source: 'seattle', permitNumber: rows[0].permitnum }).lean().orFail();
    expect(named.contacts).toMatchObject([{ kind: 'contractor', company: 'ACME BUILDERS' }]);
    expect(JSON.stringify(named.contacts)).not.toContain('license');
    const unnamed = await Permit.findOne({ source: 'seattle', permitNumber: rows[1].permitnum }).lean().orFail();
    expect(unnamed.contacts).toEqual([]);
  });

  it('never replaces a licence read before with the company alone when the page is refused later', async () => {
    portal = 'open';
    await sync.runSource('seattle', { kind: 'daily' });
    portal = 'blocked';
    clock = new Date('2026-12-28T13:00:00Z'); // past the 7 days a read stays fresh, so the pages are asked again
    const out = await sync.runSource('seattle', { kind: 'daily' });
    expect(out).toMatchObject({ ok: true, detailErrors: 40 });
    const p = await Permit.findOne({ source: 'seattle' }).lean().orFail();
    expect(JSON.stringify(p.contacts)).toContain('ACMEBL*123XY');
  });

  it('still counts the pages that did open when only some are refused', async () => {
    portal = 'open';
    const first = fakeSeattle.details;
    let n = 0;
    fakeSeattle.details = async (id: string) => { if (n++ % 4 === 0) throw new Error('403'); return first(id); };
    try {
      const out = await sync.runSource('seattle', { kind: 'daily' });
      expect(out).toMatchObject({ ok: true, leads: 40 });
      expect(out.detailErrors).toBeGreaterThan(0);
      expect(out.detailErrors).toBeLessThan(40);
    } finally { fakeSeattle.details = first; }
  });
});
