/**
 * Choosing the receipt reading model (2026-12-21): reads the receipts people already saved in the app with each model and
 * says how fast each was and how often it agreed with what the person saved. Read-only: nothing is written to the
 * database or the files; the receipts are sent to Anthropic exactly as the app sends them.
 *
 *   node --env-file=.env scripts/receipt-scan-saved.ts                    the newest 30 receipts of the last 90 days
 *   node --env-file=.env scripts/receipt-scan-saved.ts --last 50 --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5
 *   node scripts/receipt-scan-saved.ts --from-aws                         the settings from the Lambda secret instead
 *
 * --from-aws reads easy-surfaces/prod/app (us-east-2) with your own AWS sign-in (the one lambda-deploy uses) and takes
 * from it only the keys below that aren't already set. Nothing is printed or written.
 *
 * Needs DATABASE_URL, ANTHROPIC_API_KEY (and ANTHROPIC_WORKSPACE_ID with a personal key) and the file store's settings
 * (FILE_STORE / FILES_BUCKET / AWS_*), as the server has them. The pick and the comparison are src/utils/receiptScanCompare.ts.
 * Then set RECEIPT_SCAN_MODEL on the server (and in the Lambda secret) to the model you choose.
 */
import { openDb } from '../src/db/client.ts';
import * as pg from '../src/db/cardReceipts/postgres.ts';
import type { Db } from '../src/db/copy/plan.ts';
import { getFileStore } from '../src/services/fileStore.ts';
import { createReceiptScanner, type ReceiptSource } from '../src/services/receiptScan.ts';
import { PRIVATE_RECEIPT_KEY_PREFIX, privateReceiptNameOf } from '../src/utils/cardReceipts.ts';
import { isPdfSource } from '../src/utils/attachments.ts';
import { agreesWith, testableReceipts, timesOf } from '../src/utils/receiptScanCompare.ts';

// $ per million tokens (input, output), as in scripts/receipt-scan-test.ts.
const PRICES: Record<string, [number, number]> = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] };

const args = process.argv.slice(2);
const after = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const last = Math.max(1, Math.min(200, Number(after('--last')) || 30));
const models = (after('--models') || 'claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5').split(',').map((m) => m.trim()).filter(Boolean);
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
const missing = [!url && 'DATABASE_URL', !process.env.ANTHROPIC_API_KEY && 'ANTHROPIC_API_KEY'].filter(Boolean);
if (missing.length) { console.error(`Missing ${missing.join(' and ')}. Run: node scripts/receipt-scan-saved.ts --from-aws [--last 30] [--models a,b]`); process.exit(1); }
const store = getFileStore();

const day = (d: Date) => d.toISOString().slice(0, 10);
const { db, close } = await openDb(url);
try {
  const to = day(new Date());
  const from = day(new Date(Date.now() - 90 * 86_400_000));
  const rows = await pg.listExpenses(db as unknown as Db, { kind: 'range', from, to }, 2000);
  const saved = testableReceipts(rows as Record<string, unknown>[], last);
  if (!saved.length) { console.error(`No saved receipts with one file between ${from} and ${to}.`); process.exit(1); }
  const categories = (await pg.listCategories(db as unknown as Db)).map((c) => ({ name: String(c.name), label: String(c.label || c.name), active: c.active !== false }));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  console.log(`${saved.length} saved receipts (${from} to ${to}), models: ${models.join(', ')}\n`);

  const tally = Object.fromEntries(models.map((m) => [m, { ms: [] as number[], total: 0, date: 0, merchant: 0, failed: 0, cost: 0 }]));
  for (const r of saved) {
    let source: ReceiptSource;
    const name = privateReceiptNameOf(r.file);
    if (name) {
      const file = await store?.get(`${PRIVATE_RECEIPT_KEY_PREFIX}${name}`);
      if (!file) { console.log(`${r.date} ${r.merchant}: file not found, skipped`); continue; }
      source = { data: file.body.toString('base64'), mediaType: file.contentType as 'image/jpeg' };
    } else if (/^https:\/\//.test(r.file)) {
      source = { url: r.file, pdf: isPdfSource(r.file) };
    } else { console.log(`${r.date} ${r.merchant}: file not readable here, skipped`); continue; }

    console.log(`${r.date}  ${r.merchant.slice(0, 28).padEnd(28)}  saved $${(r.cents / 100).toFixed(2)}`);
    for (const model of models) {
      const started = Date.now();
      const res = await createReceiptScanner({ model })!.scan(source, { categories, today });
      const ms = Date.now() - started;
      const t = tally[model]!;
      t.ms.push(ms);
      if (!res.ok) { t.failed++; console.log(`    ${model.padEnd(18)} ✗ ${res.reason}  ${(ms / 1000).toFixed(1)}s`); continue; }
      const ok = agreesWith(r, res.scan);
      t.total += Number(ok.total); t.date += Number(ok.date); t.merchant += Number(ok.merchant);
      const [inP, outP] = PRICES[model] || [0, 0];
      t.cost += (res.usage.input * inP + res.usage.output * outP) / 1e6;
      const mark = (b: boolean) => (b ? '✓' : '✗');
      console.log(`    ${model.padEnd(18)} total ${mark(ok.total)} $${res.scan.totalCents == null ? '—' : (res.scan.totalCents / 100).toFixed(2)}  date ${mark(ok.date)}  merchant ${mark(ok.merchant)} ${res.scan.merchant.slice(0, 24)}  ${(ms / 1000).toFixed(1)}s`);
    }
  }

  console.log('\nPer model (agrees with what people saved; time per receipt):');
  for (const model of models) {
    const t = tally[model]!;
    const n = t.ms.length;
    const time = timesOf(t.ms);
    console.log(`  ${model.padEnd(18)} total ${t.total}/${n}  date ${t.date}/${n}  merchant ${t.merchant}/${n}  failed ${t.failed}  typical ${(time.median / 1000).toFixed(1)}s  slowest ${(time.slowest / 1000).toFixed(1)}s  ≈ $${(t.cost / Math.max(n - t.failed, 1) * 1050).toFixed(2)} for 1,050 a month`);
  }
} finally {
  await close();
}
