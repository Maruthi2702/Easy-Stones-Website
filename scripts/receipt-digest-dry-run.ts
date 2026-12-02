/**
 * Prints who would get which card-receipt digest, and sends nothing. Read-only: it selects staff, open receipts and time off,
 * and writes no stamp, no history line, no email and no push. Use it before the automatic reminders switch is turned on.
 *
 *   DATABASE_URL=… node scripts/receipt-digest-dry-run.ts                         what everyone would get today, any hour
 *   DATABASE_URL=… node scripts/receipt-digest-dry-run.ts --window                only people whose branch is in 8:00–12:59 right now
 *   DATABASE_URL=… node scripts/receipt-digest-dry-run.ts --now=2026-12-01T17:00:00Z   pretend it is that moment
 *   DATABASE_URL=… node scripts/receipt-digest-dry-run.ts --person=maria          one person (name or username fragment)
 *
 * Rules: src/utils/receiptDigest.ts. Who is read and how: src/services/receiptDigestPlan.ts. Needs DATABASE_URL.
 */
import { openDb } from '../src/db/client.ts';
import type { Db } from '../src/db/copy/plan.ts';
import { planDigests } from '../src/services/receiptDigestPlan.ts';
import { digestSent } from '../src/db/cardReceipts/reminders.ts';
import { SECTIONS, type Digest } from '../src/utils/receiptDigest.ts';

const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() ?? '';
const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/receipt-digest-dry-run.ts [--window] [--now=ISO] [--person=text]'); process.exit(1); }
const now = flag('now') ? new Date(flag('now')) : new Date();
if (Number.isNaN(now.getTime())) { console.error('--now must be a date like 2026-12-01T17:00:00Z'); process.exit(1); }
const only = flag('person').toLowerCase();
const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const LABEL: Record<string, string> = { upload: 'Upload', sent_back: 'Sent back', question: 'Reply needed', approve: 'Approve', team: 'Team' };

const { db, close } = await openDb(url);
try {
  const real = db as unknown as Db;
  const plan = await planDigests(real, { now, enforceWindow: process.argv.includes('--window') });
  const shown = plan.digests.filter((d) => !only || d.name.toLowerCase().includes(only));

  console.log(`Card receipt digests for ${now.toISOString()} — nothing is sent.\n`);
  for (const d of shown) {
    const already = await digestSent(d.personId, d.day, real);
    const how = [d.push && 'push', d.email && 'email'].filter(Boolean).join(' + ') || 'nothing';
    const parts = SECTIONS.filter((s) => d.counts[s]).map((s) => `${d.counts[s]} ${LABEL[s]!.toLowerCase()}`).join(', ');
    console.log(`${d.name} (${d.branch || 'no branch'}, ${d.day}) — ${how}${already ? ' — ALREADY SENT today' : ''}`);
    if (d.count) console.log(`   ${parts} · ${d.count} receipt${d.count === 1 ? '' : 's'} · ${money(d.cents)} · oldest ${d.oldest} days`);
    for (const r of d.rows) console.log(`   ${LABEL[r.section]!.padEnd(12)} ${r.merchant} · ${money(r.cents)} · ${r.date} · ${r.ageDays}d${r.both ? ' · needs both approvals' : ''}${r.holderId && r.section !== 'upload' && r.section !== 'sent_back' ? ` · ${r.holderName}` : ''}${r.push ? '' : ' (email only)'}${r.email ? '' : ' (push only)'}`);
    if (d.more) console.log(`   …and ${d.more} more`);
    for (const s of d.summary) console.log(`   Monday summary  ${s.branch}: ${s.missing} missing, ${s.waiting} waiting · oldest ${s.oldest}d · ${money(s.cents)}`);
    if (d.monthEnd) console.log(`   Month end: ${d.monthEnd.waiting} waiting, ${d.monthEnd.missing} missing`);
    console.log('');
  }
  const held = plan.held.filter((h) => !only || h.name.toLowerCase().includes(only));
  if (held.length) {
    console.log('Held back (they would be reminded, but not right now):');
    for (const h of held) console.log(`   ${h.name} — ${h.reason}`);
    console.log('');
  }
  const all = plan.digests;
  console.log(`${all.length} people: ${all.filter((d) => d.push).length} pushes, ${all.filter((d) => d.email).length} emails, ${plan.stamps.length} receipt stamps would be written, ${plan.held.length} held back.`);
} finally {
  await close();
}
