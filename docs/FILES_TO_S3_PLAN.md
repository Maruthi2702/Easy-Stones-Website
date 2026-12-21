# Plan: the last uploaded files that live in the database (2026-12-20)

Status (2026-12-21): **Fuelman is built on `feat/fuelman-pdfs-s3`, not yet live** (the owner said yes). New imports go to private S3; the
backfill of the existing rows is `scripts/fuelman-pdfs-to-s3.ts` and has **not been run**. SPS stays as it is. Order on release:
`npm run pg:migrate -- --apply` on Render for `0057` **before the push**, push, wait for Live, redeploy the Lambdas, upload one
statement and open its PDF, then the script's dry run, `--apply`, and a week later `--clear`.

Every upload goes to the file store (S3 behind CloudFront) except two kinds of file that are kept as `bytea` in Postgres.
Rules for everything else: `CLAUDE.md` → File storage, and `src/utils/noDiskUploads.test.ts`.

| What | Where it sits | Why it matters | Recommendation |
|---|---|---|---|
| **Fuelman statement PDF** (Accounting → Fuelman import) | `acct_fuelman_sources.pdf` (`bytea`, one row per report, `src/db/schema/accounting.ts`); read by `GET /api/fuelman/reports/:id/source` (`src/fuelman/router.ts`) through `sourcePdf` (`src/db/fuelman/postgres.ts`) | A permanent audit copy of every statement, sitting in the main database: it grows the database and every backup, and is not under the files rules (private, kept 5 years like receipts). | **Move it to S3, private.** |
| **SPS customer import file** (Customers → Import from SPS) | `sps_import_runs.file` (`bytea`), read by `spsGetRunFile` (`src/db/customers/writes/sps.postgres.ts`) | A working copy: the importer re-plans from it, and **the run clears it (`file: null`) when it starts**. It exists for minutes to days. | **Leave it** (see below). Revisit only if the table grows. |

Not in this plan, decided elsewhere: the delivery ePOD signatures and photos stay inline when their upload fails (a proof of
delivery is kept over a clean record — **owner decided 2026-12-21: keep them inline**); Team Files' small preview image (under 300 KB, derived from the file) stays in
its row; old Team Files records with a `/uploads/…` address are re-uploaded by hand (`KNOWN_ISSUES.md`).

## Fuelman PDFs to S3 — steps

1. **Count first (read-only).** In the Render shell: how many `acct_fuelman_sources` rows and how many MB in total
   (`select count(*), pg_size_pretty(sum(octet_length(pdf))) from acct_fuelman_sources`). If it is a few dozen small files the work
   is still right but there is no urgency.
2. **A column, not a swap.** Migration `0057`: `acct_fuelman_sources.file_key text` (nullable) and `pdf` made nullable. Schema line,
   `src/db/copy/accountingRows.ts` line and a drizzle migration are all needed (CLAUDE.md → Postgres rule). Check `src/db/reverse/`
   (the copy back to MongoDB) for the same table, or a rollback to Mongo would lose the PDF. **Apply the migration on Render
   before the push** (`npm run pg:migrate -- --apply`), then redeploy the Lambdas.
3. **Write path.** `importReport` (`src/fuelman/importReport.ts`) puts the buffer in the store under `private/Fuelman/<reportId>.pdf`
   (`kind: 'raw'`, the same private keeping as card receipts: the CDN never serves `private/`) and saves `file_key`. A failed upload
   fails the import (`FileNotStoredError`, no PDF inline).
4. **Read path.** `sourcePdf` reads from the store when `file_key` is set, else from `pdf`. The route stays exactly as it is (same
   permission checks, same headers), so no screen changes.
5. **Backfill, one script.** `scripts/fuelman-pdfs-to-s3.ts`: dry run by default, `--apply` copies each row's `pdf` to S3, checks the
   stored size and sha256 against the row, writes `file_key`, and only then (a separate `--clear` pass, after a week of real use) sets
   `pdf` to null. Re-runnable. Local `.env` is the live database: run it against a copy first.
6. **Tests.** The route returns the same bytes from either source; the import refuses when the store fails; the backfill's dry run
   changes nothing; `noDiskUploads.test.ts` stays green.
7. **Deploy.** Migration on Render, push, wait for Live, `LAMBDA_ENV=prod node scripts/lambda-deploy.ts --all`, open one old and one
   new report's PDF. Not verifiable without a real Fuelman login and a real PDF.

Risk: low. The old column stays until the `--clear` pass, so every step can be undone; the work is mostly the copy-script and the
reverse-sync line.

## SPS import file — why leave it

It is cleared when the run starts, so the table holds only imports not yet started; moving a transient working file means a second
copy of the same data in S3 that also has to be deleted when the run starts or is abandoned. If it ever needs to move, the same
column-then-swap steps apply, with deletion on `file: null`.

## Decisions needed from the owner

1. Do Fuelman PDFs move (recommended)? Need the step-1 count first.
2. Keep SPS import files in the database (recommended)?
3. The ePOD: when an upload fails, refuse the save (driver retries; no inline signature) or keep the signature inline as today? **Decided 2026-12-21: keep it inline.**
