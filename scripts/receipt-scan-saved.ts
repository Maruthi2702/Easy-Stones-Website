/**
 * Choosing the receipt reading model (2026-12-21): reads receipts with each model and says how fast each was and how
 * often it agreed — with what the person saved (database), or with the reference model's reading (--files-only).
 * Read-only: nothing is written to the database or the files; the receipts are sent to Anthropic exactly as the app
 * sends them.
 *
 *   node --env-file=.env scripts/receipt-scan-saved.ts                    the newest 30 saved receipts of the last 90 days
 *   node --env-file=.env scripts/receipt-scan-saved.ts --last 50 --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5
 *   node scripts/receipt-scan-saved.ts --from-aws                         the settings from the Lambda secret instead
 *   node scripts/receipt-scan-saved.ts --from-aws --files-only            no database: the newest stored receipt files,
 *                                                                         compared with the reference model (Opus) reading
 *
 * --from-aws reads easy-surfaces/prod/app (us-east-2) with your own AWS sign-in (the one lambda-deploy uses) and takes
 * from it only the keys below that aren't already set. Nothing is printed or written. --files-only is for a computer
 * that can't reach the database: it lists the private receipt files in S3 with the same sign-in.
 *
 * The pick and the comparison are src/utils/receiptScanCompare.ts. Then set RECEIPT_SCAN_MODEL on the server (and in the
 * Lambda secret) to the model you choose.
 */
import { openDb } from '../src/db/client.ts';
import * as pg from '../src/db/cardReceipts/postgres.ts';
import type { Db } from '../src/db/copy/plan.ts';
import { getFileStore } from '../src/services/fileStore.ts';
import { createReceiptScanner, type ReceiptSource } from '../src/services/receiptScan.ts';
import { PRIVATE_RECEIPT_KEY_PREFIX, STARTING_CATEGORIES, categoryKey, privateReceiptNameOf } from '../src/utils/cardReceipts.ts';
import { isPdfSource } from '../src/utils/attachments.ts';
import { agreesWith, newestReceiptFiles, referenceFrom, testableReceipts, timesOf, type SavedReceipt } from '../src/utils/receiptScanCompare.ts';

// $ per million tokens (input, output), as in scripts/receipt-scan-test.ts.
const PRICES: Record<string, [number, number]> = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] };

const args = process.argv.slice(2);
const after = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const last = Math.max(1, Math.min(200, Number(after('--last')) || 30));
const models = (after('--models') || 'claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5').split(',').map((m) => m.trim()).filter(Boolean);
const filesOnly = args.includes('--files-only');

/** What the script needs from the server's settings. */
const NEEDED = ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_WORKSPACE_ID', 'FILE_STORE', 'FILES_BUCKET', 'FILES_CDN_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const;
if (args.includes('--from-aws')) {
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  try {
    const answer = await new SecretsManagerClient({ region: 'us-east-2' }).send(new GetSecretValueCommand({ SecretId: 'easy-surfaces/prod/app' }));
    const secret = JSON.parse(answer.SecretString || '{}') as Record<string, unknown>;
    for (const key of NEEDED) if (!process.env[key] && typeof secret[key] === 'string' && secret[key]) process.env[key] = secret[key] as string;
    process.env.AWS_REGION ||= 'us-east-2';
  } catch (err) {
    console.error(`Couldn't read the Lambda secret with your AWS sign-in: ${(err as Error).name}. Sign in to AWS as you do for lambda-deploy and try again.`);
    process.exit(1);
  }
}
const url = process.env.DATABASE_URL ?? '';
const missing = [!filesOnly && !url && 'DATABASE_URL', !process.env.ANTHROPIC_API_KEY && 'ANTHROPIC_API_KEY'].filter(Boolean);
if (missing.length) { console.error(`Missing ${missing.join(' and ')}. Run: node scripts/receipt-scan-saved.ts --from-aws [--files-only] [--last 30] [--models a,b]`); process.exit(1); }
const store = getFileStore();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
const day = (d: Date) => d.toISOString().slice(0, 10);
type Category = { name: string; label: string; active: boolean };
const READABLE = /^(image\/(jpeg|png|gif|webp)|application\/pdf)$/;

/** A stored receipt as the reader gets it (the app sends a private file as bytes), or null when it can't be read here. */
async function sourceOf(file: string): Promise<ReceiptSource | null> {
  const name = privateReceiptNameOf(file);
  const key = name ? `${PRIVATE_RECEIPT_KEY_PREFIX}${name}` : file.startsWith(PRIVATE_RECEIPT_KEY_PREFIX) ? file : '';
  if (key) {
    const got = await store?.get(key);
    if (!got || !READABLE.test(got.contentType)) return null;
    return { data: got.body.toString('base64'), mediaType: got.contentType as 'image/jpeg' };
  }
  return /^https:\/\//.test(file) ? { url: file, pdf: isPdfSource(file) } : null;
}

type Item = { file: string; saved: SavedReceipt | null };

/** Without the database: the newest private receipt files in S3, and the starting category list. */
async function fromFiles(): Promise<{ list: Item[]; categories: Category[]; done: () => Promise<void> }> {
  if (!store || store.backend !== 's3' || !process.env.FILES_BUCKET) { console.error('--files-only needs the S3 file store (FILE_STORE=s3 and FILES_BUCKET).'); process.exit(1); }
  const { S3Client, ListObjectsV2Command } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({ region: process.env.AWS_REGION || 'us-east-2' });
  const objects: { Key?: string; LastModified?: Date }[] = [];
  let token: string | undefined;
  try {
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: process.env.FILES_BUCKET, Prefix: PRIVATE_RECEIPT_KEY_PREFIX, ContinuationToken: token }));
      objects.push(...(page.Contents ?? []));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token && objects.length < 20_000);
  } catch (err) {
    console.error(`Couldn't list the receipt files in S3 with your AWS sign-in: ${(err as Error).name}.`);
    process.exit(1);
  }
  const categories = STARTING_CATEGORIES.map((c) => ({ name: categoryKey(c.label), label: c.label, active: true }));
  return { list: newestReceiptFiles(objects, last).map((file) => ({ file, saved: null })), categories, done: async () => {} };
}

/** With the database: the receipts people saved in the last 90 days, and the live category list. */
async function fromDatabase(): Promise<{ list: Item[]; categories: Category[]; done: () => Promise<void> }> {
  const { db, close } = await openDb(url);
  try {
    const to = day(new Date());
    const from = day(new Date(Date.now() - 90 * 86_400_000));
    const rows = await pg.listExpenses(db as unknown as Db, { kind: 'range', from, to }, 2000);
    const categories = (await pg.listCategories(db as unknown as Db)).map((c) => ({ name: String(c.name), label: String(c.label || c.name), active: c.active !== false }));
    return { list: testableReceipts(rows as Record<string, unknown>[], last).map((saved) => ({ file: saved.file, saved })), categories, done: close };
  } catch (err) {
    await close();
    const why = (err as { cause?: { message?: string } }).cause?.message || String((err as Error).message).split('\n')[0]?.slice(0, 120);
    console.error(`Couldn't read the database (${why}). From a computer that can't reach it, add --files-only.`);
    process.exit(1);
  }
}

const { list, categories, done } = filesOnly ? await fromFiles() : await fromDatabase();
try {
  if (!list.length) { console.error('No receipts to read.'); process.exit(1); }
  // Without saved answers the reference model (Opus if listed, else the first) reads first and the others are compared with it.
  const reference = filesOnly ? (models.includes('claude-opus-5-5') ? 'claude-opus-5-5' : models[0]!) : '';
  const order = reference ? [reference, ...models.filter((m) => m !== reference)] : models;
  console.log(`${list.length} receipts, models: ${order.join(', ')}${reference ? ` (compared with ${reference})` : ' (compared with what people saved)'}\n`);

  const tally = Object.fromEntries(order.map((m) => [m, { ms: [] as number[], compared: 0, total: 0, date: 0, merchant: 0, failed: 0, cost: 0 }]));
  for (const item of list) {
    const source = await sourceOf(item.file);
    if (!source) { console.log(`${item.file.split('/').pop()}: can't be read here, skipped`); continue; }
    let saved = item.saved;
    console.log(saved ? `${saved.date}  ${saved.merchant.slice(0, 28).padEnd(28)}  saved $${(saved.cents / 100).toFixed(2)}` : String(item.file.split('/').pop()));
    for (const model of order) {
      const started = Date.now();
      const res = await createReceiptScanner({ model })!.scan(source, { categories, today });
      const ms = Date.now() - started;
      const t = tally[model]!;
      t.ms.push(ms);
      if (!res.ok) { t.failed++; console.log(`    ${model.padEnd(18)} ✗ ${res.reason}  ${(ms / 1000).toFixed(1)}s`); continue; }
      const [inP, outP] = PRICES[model] || [0, 0];
      t.cost += (res.usage.input * inP + res.usage.output * outP) / 1e6;
      const shown = `$${res.scan.totalCents == null ? '—' : (res.scan.totalCents / 100).toFixed(2)}  ${res.scan.date || '—'}  ${res.scan.merchant.slice(0, 24) || '—'}`;
      if (model === reference) {
        saved = referenceFrom(res.scan, item.file);
        console.log(`    ${model.padEnd(18)} ${shown}  ${(ms / 1000).toFixed(1)}s  (reference)`);
        continue;
      }
      if (!saved) { console.log(`    ${model.padEnd(18)} ${shown}  ${(ms / 1000).toFixed(1)}s`); continue; }
      const ok = agreesWith(saved, res.scan);
      t.compared++; t.total += Number(ok.total); t.date += Number(ok.date); t.merchant += Number(ok.merchant);
      const mark = (b: boolean) => (b ? '✓' : '✗');
      console.log(`    ${model.padEnd(18)} total ${mark(ok.total)} date ${mark(ok.date)} merchant ${mark(ok.merchant)}  ${shown}  ${(ms / 1000).toFixed(1)}s`);
    }
  }

  console.log(`\nPer model (agrees with ${reference || 'what people saved'}; time per receipt):`);
  for (const model of order) {
    const t = tally[model]!;
    const n = t.ms.length;
    const time = timesOf(t.ms);
    const agree = model === reference ? 'reference' : `total ${t.total}/${t.compared}  date ${t.date}/${t.compared}  merchant ${t.merchant}/${t.compared}`;
    console.log(`  ${model.padEnd(18)} ${agree}  failed ${t.failed}  typical ${(time.median / 1000).toFixed(1)}s  slowest ${(time.slowest / 1000).toFixed(1)}s  ≈ $${(t.cost / Math.max(n - t.failed, 1) * 1050).toFixed(2)} for 1,050 a month`);
  }
} finally {
  await done();
}
