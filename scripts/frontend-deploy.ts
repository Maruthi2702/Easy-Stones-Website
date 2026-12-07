/**
 * Put the built site in the front door's bucket (aws-infra's front-door stack). Nothing else deploys the site.
 *
 *   npm run build                      (with the VITE_* settings the live site needs, e.g. VITE_REALTIME_WS_URL)
 *   node scripts/frontend-deploy.ts --bucket <SiteBucketName> [--dist dist] [--region us-east-2] [--prune] [--dry-run]
 *
 * Order and cache headers are `src/utils/siteDeploy.ts`: new build files first, `index.html` last, so a visitor
 * mid-deploy gets the old site or the new one. CloudFront rechecks the entry files within a second, so nothing is
 * invalidated. `--prune` deletes files no longer in the build once they are two weeks old. `--dry-run` reads the
 * folder, checks the build and prints the plan; it calls no AWS service. Credentials: the usual AWS chain
 * (AWS_PROFILE, SSO, env). Never run against the live domain's bucket before the staging address has been clicked through.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSOCIATION_KEY, associationBody, buildProblems, oldKeys, planSite } from '../src/utils/siteDeploy.ts';
import type { PlannedFile } from '../src/utils/siteDeploy.ts';

const argValue = (argv: string[], name: string) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };

/** Every file under `dir`, as `/`-separated keys relative to it. */
export function walk(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

/** Runs `work` on every item, `limit` at a time. */
async function inParallel<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

export async function main(argv = process.argv.slice(2)) {
  const bucket = argValue(argv, '--bucket');
  const dist = path.resolve(argValue(argv, '--dist') || 'dist');
  const region = argValue(argv, '--region') || 'us-east-2';
  const dryRun = argv.includes('--dry-run');
  const prune = argv.includes('--prune');
  if (!bucket && !dryRun) throw new Error('usage: node scripts/frontend-deploy.ts --bucket <SiteBucketName> [--dist dist] [--region us-east-2] [--prune] [--dry-run]');
  if (!fs.existsSync(dist)) throw new Error(`${dist} does not exist — run \`npm run build\` first.`);

  const keys = walk(dist);
  const indexPath = path.join(dist, 'index.html');
  const problems = buildProblems(keys, fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : undefined);
  if (problems.length) throw new Error(`Not uploading:\n  ${problems.join('\n  ')}`);

  const plan = planSite(keys);
  const bytesOf = (f: PlannedFile) => (f.key === ASSOCIATION_KEY ? Buffer.byteLength(associationBody()) : fs.statSync(path.join(dist, f.key)).size);
  const total = plan.reduce((n, f) => n + bytesOf(f), 0);
  console.log(`${plan.length} files, ${(total / 1048576).toFixed(1)} MB from ${dist}${dryRun ? ' — DRY RUN, nothing sent' : ` → s3://${bucket} (${region})`}`);
  for (const stage of [1, 2, 3] as const) {
    const files = plan.filter((f) => f.stage === stage);
    console.log(`  ${['', 'build files', 'other files', 'entry files (last)'][stage]}: ${files.length}${stage === 3 ? ` — ${files.map((f) => f.key).join(', ')}` : ''}`);
  }
  if (dryRun) return plan;

  const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({ region });
  const put = (f: PlannedFile) => s3.send(new PutObjectCommand({
    Bucket: bucket!, Key: f.key, ContentType: f.contentType, CacheControl: f.cacheControl,
    Body: f.key === ASSOCIATION_KEY ? associationBody() : fs.readFileSync(path.join(dist, f.key))
  }));
  for (const stage of [1, 2, 3] as const) {
    // The entry files go one after another, in order: index.html must be the last thing that lands.
    await inParallel(plan.filter((f) => f.stage === stage), stage === 3 ? 1 : 8, async (f) => { await put(f); });
    console.log(`  uploaded ${['', 'build files', 'other files', 'entry files'][stage]}`);
  }

  if (prune) {
    const existing: Array<{ key: string; modifiedMs: number }> = [];
    let token: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket!, ContinuationToken: token }));
      for (const o of page.Contents ?? []) if (o.Key) existing.push({ key: o.Key, modifiedMs: o.LastModified?.getTime() ?? Date.now() });
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    const gone = oldKeys(existing, new Set(plan.map((f) => f.key)), Date.now());
    for (let i = 0; i < gone.length; i += 1000) {
      await s3.send(new DeleteObjectsCommand({ Bucket: bucket!, Delete: { Objects: gone.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
    }
    console.log(`  removed ${gone.length} old files (not in this build, over two weeks old)`);
  }
  console.log('Done. The entry files are rechecked by CloudFront within a second; nothing needs invalidating.');
  return plan;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error((err as Error).message || err); process.exit(1); });
}
