/**
 * One-off: set customers' Level from a spreadsheet with a "Company" and a "Level" column
 * (first sheet; e.g. "SPS upload for level change 12-2-26.xlsx").
 *
 *   node scripts/sps-level-update.ts <file.xlsx>                  # dry run: every change, and what was left alone
 *   node scripts/sps-level-update.ts <file.xlsx> --apply          # back up, then write
 *   node scripts/sps-level-update.ts --undo <backup.json>         # put the saved levels back
 *   add --location=Atlanta to consider only that branch's customers (a customer at any other
 *   branch is not matched, so a same-named customer elsewhere is neither changed nor "ambiguous")
 *
 * Runs against DATABASE_URL (on Render: the service → Shell; the file has to be on that machine).
 * Rules are src/utils/customerLevelUpdate.ts (tested): company names match the way an SPS
 * name does, nothing looser; a name nobody has, two customers have, or the sheet gives two
 * levels is listed and left alone. `level` and `price_level` change together, and a row is
 * written only if the customer still has the level read here. The originals are saved to
 * scripts/merge-backups/ first. Nothing else on the customer changes (not the branch, rep or
 * status). A level change moves that customer's visit-schedule rhythm (Level → weeks), so
 * its next-due date moves too; the Customers dropdown can take up to ten minutes to show it.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import * as XLSX from 'xlsx';
import { iamPoolConfig, iamTargetFrom } from '../src/db/rdsConnection.ts';
import { planLevelUpdates, type SheetRow } from '../src/utils/customerLevelUpdate.ts';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const undoAt = args.includes('--undo') ? args[args.indexOf('--undo') + 1] : '';
const file = args.find((a) => !a.startsWith('--') && a !== undoAt);
const location = args.find((a) => a.startsWith('--location='))?.slice('--location='.length).trim() || '';
const BACKUP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'merge-backups');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
if (!undoAt && !file) {
  console.error('Usage: sps-level-update.ts <file.xlsx> [--apply]   |   --undo <backup.json>');
  process.exit(1);
}

const target = iamTargetFrom(url, process.env.AWS_REGION);
const client = new pg.Client(target ? await iamPoolConfig(target) : { connectionString: url, connectionTimeoutMillis: 10_000 });
await client.connect();

type Saved = { id: string; company: string; level: string; priceLevel: number; to: string };

const write = async (rows: { id: string; set: string; setPrice: number; onlyIf: string }[]) => {
  let done = 0;
  const skipped: string[] = [];
  await client.query('BEGIN');
  try {
    for (const r of rows) {
      const res = await client.query(
        'UPDATE customers SET level = $1, price_level = $2, updated_at = now() WHERE id = $3 AND level = $4',
        [r.set, r.setPrice, r.id, r.onlyIf]
      );
      if (res.rowCount === 1) done += 1;
      else skipped.push(r.id);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
  return { done, skipped };
};

try {
  if (undoAt) {
    const saved: Saved[] = JSON.parse(fs.readFileSync(undoAt, 'utf8')).customers;
    const { done, skipped } = await write(saved.map((s) => ({ id: s.id, set: s.level, setPrice: s.priceLevel, onlyIf: s.to })));
    console.log(`Put back ${done} of ${saved.length}.${skipped.length ? ` ${skipped.length} had changed since and were left: ${skipped.join(', ')}` : ''}`);
  } else {
    const book = XLSX.read(fs.readFileSync(file!));
    const sheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets[book.SheetNames[0]], { defval: '' });
    if (sheet.length === 0 || !('Company' in sheet[0]) || !('Level' in sheet[0])) {
      throw new Error('The first sheet needs "Company" and "Level" columns.');
    }
    const rows: SheetRow[] = sheet.map((r) => ({ company: String(r.Company ?? ''), level: String(r.Level ?? '') }));
    const { rows: customers } = await client.query<{ id: string; company: string; level: string; priceLevel: number }>(
      `SELECT c.id, c.company, c.level, c.price_level AS "priceLevel"
         FROM customers c LEFT JOIN locations l ON l.id = c.location_id
        WHERE $1::text = '' OR lower(l.name) = lower($1::text)`,
      [location]
    );
    if (location && customers.length === 0) throw new Error(`No customers at a location called "${location}".`);
    const plan = planLevelUpdates(rows, customers);

    const moves = new Map<string, number>();
    for (const c of plan.changes) moves.set(`${c.from} → ${c.to}`, (moves.get(`${c.from} → ${c.to}`) ?? 0) + 1);
    console.log(`${rows.length} rows in the sheet, ${customers.length} customers${location ? ` at ${location}` : ' in the database'}.`);
    console.log(`Will change: ${plan.changes.length}   Already right: ${plan.same}`);
    for (const [m, n] of [...moves].sort((a, b) => b[1] - a[1])) console.log(`  ${m}: ${n}`);
    const left = (label: string, list: string[]) => list.length && console.log(`\nLeft alone — ${label} (${list.length}):\n  ${list.join('\n  ')}`);
    left('no customer with that name', plan.notFound);
    left('more than one customer with that name', plan.ambiguous);
    left('the sheet gives it two levels', plan.conflicting);
    left('level is not Level - 1…4', plan.badLevel.map((b) => `${b.company} (${b.level || 'blank'})`));

    if (!apply) {
      console.log('\nDry run — nothing written. Add --apply to write.');
    } else if (plan.changes.length === 0) {
      console.log('\nNothing to change.');
    } else {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      const backup = path.join(BACKUP_DIR, `level-update-${Date.now()}.json`);
      const saved: Saved[] = plan.changes.map((c) => ({ id: c.id, company: c.company, level: c.from, priceLevel: c.fromPrice, to: c.to }));
      fs.writeFileSync(backup, JSON.stringify({ file: path.basename(file!), at: new Date().toISOString(), customers: saved }, null, 1));
      console.log(`\nSaved the originals to ${backup}`);
      const { done, skipped } = await write(plan.changes.map((c) => ({ id: c.id, set: c.to, setPrice: c.toPrice, onlyIf: c.from })));
      console.log(`Changed ${done} of ${plan.changes.length}.${skipped.length ? ` ${skipped.length} changed since they were read and were left: ${skipped.join(', ')}` : ''}`);
      console.log(`Undo: node scripts/sps-level-update.ts --undo ${backup}`);
    }
  }
} finally {
  await client.end();
}
