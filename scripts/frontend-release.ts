/**
 * Build the site from a commit and put it on the front door — the one command for a front-end release (2026-12-20).
 *
 *   npm run site:release                        # origin/main → app.easystones.com's bucket, then a check of the live address
 *   npm run site:release -- --dry-run           # build and check it, upload nothing
 *   npm run site:release -- --ref <sha|branch> --url https://d216sn86cu0s66.cloudfront.net   # a staging look first
 *
 * Why not just `npm run build`: a build from your own checkout takes whatever is uncommitted, your local `.env`
 * (`VITE_API_URL` points the browser at one server), and no one can say which commit the site is. This builds a clean
 * copy of the commit in a temporary worktree, with `src/utils/siteRelease.ts`'s settings: the live socket path, the files
 * address, and the maps key / map id from your `.env` (never printed, never in git). It refuses a build that names a local
 * server, then runs `scripts/frontend-deploy.ts` (new files first, index.html last, nothing to invalidate) and asks the
 * live address the questions in SMOKE_CHECKS. The site is NOT updated by a push to `main`; it changes only when this runs.
 * Needs AWS credentials (the usual chain) and the repo's node_modules. Rolling back = run it again with an older `--ref`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { main as deploy, walk } from './frontend-deploy.ts';
import { SMOKE_CHECKS, bundleProblems, judge, parseDotEnv, releaseEnv, sameBuild } from '../src/utils/siteRelease.ts';

/** The prod front-door stack's site bucket and its address (aws-infra, easy-surfaces-prod-front-door). */
const DEFAULT_BUCKET = 'easy-surfaces-prod-website-site-533848567248-us-east-2';
const DEFAULT_URL = 'https://app.easystones.com';

const argValue = (argv: string[], name: string) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

export async function release(argv = process.argv.slice(2), repo = process.cwd()) {
  const ref = argValue(argv, '--ref') || 'origin/main';
  const bucket = argValue(argv, '--bucket') || DEFAULT_BUCKET;
  const url = (argValue(argv, '--url') || DEFAULT_URL).replace(/\/+$/, '');
  const dryRun = argv.includes('--dry-run');

  git(repo, 'fetch', '--quiet', 'origin');
  const sha = git(repo, 'rev-parse', '--short=8', `${ref}^{commit}`);
  console.log(`Building ${ref} (${sha}) → ${dryRun ? 'nothing will be uploaded' : `s3://${bucket}, then checking ${url}`}`);

  const { env, missing } = releaseEnv(process.env, fs.existsSync(path.join(repo, '.env')) ? parseDotEnv(fs.readFileSync(path.join(repo, '.env'), 'utf8')) : {});
  if (missing.length) throw new Error(`Not building: ${missing.join(', ')} not set (put them in .env or the shell — the live site's maps need them).`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'es-site-'));
  const tree = path.join(work, 'tree');
  try {
    git(repo, 'worktree', 'add', '--detach', '--quiet', tree, sha);
    // The same packages when the lockfile hasn't changed; a fresh install only when it has.
    const sameLock = spawnSync('git', ['diff', '--quiet', 'HEAD', sha, '--', 'package-lock.json'], { cwd: repo }).status === 0;
    if (sameLock && fs.existsSync(path.join(repo, 'node_modules'))) fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tree, 'node_modules'));
    else { console.log('package-lock.json differs from this checkout: npm ci …'); execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tree, stdio: 'inherit' }); }

    // Only PATH-like basics plus the VITE_* settings: nothing else from this shell can end up in the build.
    const buildEnv = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env };
    execFileSync('npm', ['run', 'build'], { cwd: tree, stdio: 'inherit', env: buildEnv });

    const dist = path.join(tree, 'dist');
    const keys = walk(dist);
    const leaks = bundleProblems(keys.filter((k) => /\.(js|mjs|html|css)$/.test(k)).map((k) => ({ key: k, text: fs.readFileSync(path.join(dist, k), 'utf8') })));
    if (leaks.length) throw new Error(`Not uploading — the build contains:\n  ${leaks.join('\n  ')}`);

    const uploaded = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    if (dryRun) { await deploy(['--dist', dist, '--dry-run']); console.log('Dry run: the build is good, nothing was sent.'); return { sha, ok: true }; }

    await deploy(['--dist', dist, '--bucket', bucket, '--prune']);
    const bad = await smoke(url, uploaded);
    if (bad.length) throw new Error(`Uploaded ${sha}, but the live address does not look right:\n  ${bad.join('\n  ')}\nRoll back: npm run site:release -- --ref <the previous commit>`);
    console.log(`Done: ${url} serves ${ref} (${sha}).`);
    return { sha, ok: true };
  } finally {
    try { git(repo, 'worktree', 'remove', '--force', tree); } catch { /* the folder goes with the temp dir */ }
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Ask the live address SMOKE_CHECKS' questions, and whether it is serving the build just uploaded. Returns what is wrong. */
async function smoke(url: string, uploadedIndex: string): Promise<string[]> {
  const bad: string[] = [];
  for (const check of SMOKE_CHECKS) {
    const res = await fetch(`${url}${check.path}`, { redirect: 'manual' });
    const r = judge(check, { status: res.status, contentType: res.headers.get('content-type') ?? '', body: await res.text() });
    console.log(`  ${r.ok ? '✔' : '✘'} ${r.name} — ${r.detail}`);
    if (!r.ok) bad.push(`${r.name}: ${r.detail}`);
  }
  // CloudFront rechecks index.html within a second; give it a few tries.
  let same = false;
  for (let i = 0; i < 5 && !same; i++) {
    same = sameBuild(uploadedIndex, await (await fetch(`${url}/?v=${Date.now()}`)).text());
    if (!same) await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`  ${same ? '✔' : '✘'} the live page is the build just uploaded`);
  if (!same) bad.push('the live page is not the build just uploaded');
  return bad;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  release().catch((err) => { console.error((err as Error).message || err); process.exit(1); });
}
