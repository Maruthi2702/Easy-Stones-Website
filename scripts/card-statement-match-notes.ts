/**
 * Writes "Matched to … charge …" into the Activity of receipts a statement line already answers, which were matched before the
 * check wrote that line itself (2026-11-29). Nothing else changes: not the match, not `updatedAt`, not a status or an approval.
 *
 *   DATABASE_URL=… node scripts/card-statement-match-notes.ts           dry run: lists what it would write
 *   DATABASE_URL=… node scripts/card-statement-match-notes.ts --apply   writes them (one transaction, under the check's lock)
 *
 * A receipt whose history already mentions the line's reference (a Missing receipt row the check made, a hand match, a match
 * already noted) is left alone, so it is safe to run twice. The time is the later of the receipt's creation and the line's first
 * upload, and the note sits in time order among the receipt's other lines. Rules and reasons: src/db/cardStatements/matchNotes.ts.
 * Needs DATABASE_URL (the Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { planMatchNotes, applyMatchNotes } from '../src/db/cardStatements/matchNotes.ts';
import type { Db } from '../src/db/copy/plan.ts';

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/card-statement-match-notes.ts [--apply]'); process.exit(1); }

const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const { db, close } = await openDb(url);
try {
  const real = db as unknown as Db;
  const plan = await planMatchNotes(real);
  console.log(`Receipts a statement line answers: ${plan.linked}`);
  console.log(`  already say so (or were made from the line): ${plan.alreadyTold}`);
  console.log(`  to be noted: ${plan.notes.length}`);
  for (const n of plan.notes.slice(0, 40)) {
    console.log(`  ${n.at.toISOString().slice(0, 16)}  ${n.holderName.padEnd(22)} ${n.merchant.slice(0, 28).padEnd(28)} ${money(n.cents).padStart(10)}  ${n.reference}`);
  }
  if (plan.notes.length > 40) console.log(`  … and ${plan.notes.length - 40} more`);
  if (!apply) console.log('\nDry run: nothing written. Add --apply to write them.');
  else {
    const out = await applyMatchNotes(real, plan);
    console.log(`\nWritten: ${out.written}${out.skipped ? ` (skipped ${out.skipped}: changed since the list was read)` : ''}`);
  }
} finally {
  await close();
}
