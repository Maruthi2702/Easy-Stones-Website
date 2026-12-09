/**
 * Moves receipts saved before 2026-11-20 off public links: each file is copied into private storage (S3 `private/CardReceipts/`)
 * and the expense gets the app's own address, which opens only for people who may see that receipt. Run in the Render shell
 * (it needs DATABASE_URL and the S3 file store settings):
 *
 *   node scripts/card-receipts-private.ts                               dry run: counts and lists the public receipt files
 *   node scripts/card-receipts-private.ts --copy                        copies them and swaps the links; prints a run id
 *   node scripts/card-receipts-private.ts --undo <run>                  puts that run's public links back (while the files exist)
 *   node scripts/card-receipts-private.ts --delete-public <run>         dry run: the public files that run replaced
 *   node scripts/card-receipts-private.ts --delete-public <run> --apply deletes them (do this only after checking receipts open)
 *
 * Nothing about a receipt changes but where its file is kept: no history line, `updatedAt` stays. A receipt edited while the
 * copy runs is skipped (run it again). Files on the server's disk or links this app didn't store are listed, never fetched.
 * Rules: src/db/cardReceipts/privateFiles.ts and src/services/receiptPrivateCopy.ts.
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../src/db/client.ts';
import { getFileStore } from '../src/services/fileStore.ts';
import { planPrivateMove, undoPrivateMove, publicFilesToDelete } from '../src/db/cardReceipts/privateFiles.ts';
import { runPrivateCopy } from '../src/services/receiptPrivateCopy.ts';
import type { Db } from '../src/db/copy/plan.ts';

const args = process.argv.slice(2);
const after = (flag: string) => { const i = args.indexOf(flag); return i === -1 ? '' : args[i + 1] ?? ''; };
const copy = args.includes('--copy');
const undo = after('--undo');
const remove = after('--delete-public');
const apply = args.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url || (args.includes('--undo') && !undo) || (args.includes('--delete-public') && !remove)) {
  console.error('Usage: DATABASE_URL=… node scripts/card-receipts-private.ts [--copy | --undo <run> | --delete-public <run> [--apply]]');
  process.exit(1);
}

const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const { db, close } = await openDb(url);
try {
  const real = db as unknown as Db;
  if (undo) {
    const out = await undoPrivateMove(real, undo);
    console.log(`Run ${undo}: ${out.found} receipts. Put back: ${out.restored}. Left as they are (changed since): ${out.changed}.`);
  } else if (remove) {
    const { urls, kept } = await publicFilesToDelete(real, remove);
    console.log(`Run ${remove}: ${urls.length} public files no receipt holds any more.${kept ? ` ${kept} receipts changed since the run — their files are kept.` : ''}`);
    for (const u of urls.slice(0, 20)) console.log(`  ${u}`);
    if (urls.length > 20) console.log(`  … and ${urls.length - 20} more`);
    if (!apply) console.log('\nDry run: nothing deleted. Add --apply to delete them (an undo has nothing to put back after that).');
    else {
      const store = getFileStore();
      if (!store) throw new Error('No file store is set up here.');
      let gone = 0;
      for (const u of urls) if (await store.remove(u)) gone += 1;
      console.log(`\nDeleted: ${gone} of ${urls.length}.${gone < urls.length ? ' The rest could not be deleted (see the log above); run it again.' : ''}`);
      console.log('The CDN may still serve a deleted file from its cache for a while.');
    }
  } else {
    const plan = await planPrivateMove(real);
    const files = plan.items.reduce((n, i) => n + i.files.length, 0);
    console.log(`Receipts with a file: ${plan.withFiles} (private already: ${plan.privateOnly})`);
    console.log(`Receipts with a public file: ${plan.items.length} — ${files} files: CDN ${plan.counts.cdn}, Cloudinary ${plan.counts.cloudinary}, server disk ${plan.counts.disk}, other links ${plan.counts.other}`);
    for (const i of plan.items.slice(0, 40)) {
      console.log(`  ${i.day}  ${i.holderName.slice(0, 22).padEnd(22)} ${i.merchant.slice(0, 28).padEnd(28)} ${money(i.cents).padStart(10)}  ${i.files.map(f => f.kind).join(', ')}${i.voided ? '  (voided)' : ''}`);
    }
    if (plan.items.length > 40) console.log(`  … and ${plan.items.length - 40} more`);
    if (!copy) console.log('\nDry run: nothing copied. Add --copy to copy them into private storage.');
    else {
      const store = getFileStore();
      if (!store) throw new Error('No file store is set up here.');
      const runId = `private-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${randomBytes(2).toString('hex')}`;
      console.log(`\nRun ${runId}`);
      const out = await runPrivateCopy(real, plan, { store }, runId, (done, total) => { if (done % 25 === 0 || done === total) console.log(`  ${done} / ${total}`); });
      console.log(`Moved: ${out.moved} receipts (${out.copied} files copied). Changed while running, skipped: ${out.changed}.`);
      if (out.problems.length) {
        console.log(`Not copied (${out.problems.length}):`);
        for (const p of out.problems) console.log(`  ${p.expenseId}  ${p.problem}  ${p.url}`);
      }
      console.log(`\nOpen a few moved receipts in the app. To put the links back: --undo ${runId}. When they open, delete the public files: --delete-public ${runId}`);
    }
  }
} finally {
  await close();
}
