/**
 * One way in (design: the claude.ai Doc **Who sees whom**, "Keeping it correct"): every people screen asks scopeOf /
 * reachOf (teamScope.ts) for whose work someone sees, from the role's level (accessLevels.ts). This test reads the app's
 * source and fails when a new file works out a team another way, names a feature that isn't on the list, or reads the
 * frozen pre-levels rules.
 *
 * Left on purpose, each a decision and not an accident (listed so they can't grow):
 *   - Card receipts (seeing, reminders) and Weekly Report reading still ask the locations team (teamOfRequest /
 *     teammatesOf), which is the same answer as their My locations level. They move to scopeOf in a later phase, when
 *     their own My people level is added (design: phases 3 and 4).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURES } from './accessLevels.ts';

const ROOT = join(import.meta.dirname, '..');
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'testing' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
const files = () => [...sourceFiles(ROOT), join(ROOT, '..', 'server.ts')].map((f) => ({ rel: relative(ROOT, f), text: readFileSync(f, 'utf8') }));

const TEAM_CALLS_ALLOWED = new Set([
  'utils/teamScope.ts', // defines them
  'services/teamDirectory.ts', // teamOfRequest, for the files below
  'routes/cardReceipts.ts', 'routes/cardReceiptReminders.ts', // later phase
  'utils/weeklyReport.ts' // later phase (phase 4)
]);

describe('one way to decide whose work someone sees', () => {
  it('finds no team worked out outside scopeOf / reachOf, except the listed later-phase screens', () => {
    const hits: string[] = [];
    for (const { rel, text } of files()) {
      if (TEAM_CALLS_ALLOWED.has(rel) || rel === 'utils/accessLegacy.ts' || rel === 'utils/accessCheck.ts') continue;
      text.split('\n').forEach((line, i) => {
        if (/\b(teammatesOf|teamOfRequest)\(/.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//')) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('names only features on the list wherever a level or scope is asked for', () => {
    const known = new Set(FEATURES.map((f) => f.id));
    const unknown: string[] = [];
    const pattern = /\b(?:levelOf|levelFromPermissions|scopeOf|scopeOfRequest|seesOthers|withLevel)\([^)]*?'([a-z_]+)'/g;
    for (const { rel, text } of files()) {
      for (const m of text.matchAll(pattern)) if (!known.has(m[1])) unknown.push(`${rel}: ${m[1]}`);
    }
    expect(unknown).toEqual([]);
  });

  it('never lets the app read the frozen pre-levels rules (only the parity test and the check script may)', () => {
    const readers = files().filter(({ rel, text }) => !['utils/accessLegacy.ts', 'utils/accessCheck.ts'].includes(rel) && /accessLegacy/.test(text)).map((f) => f.rel);
    expect(readers).toEqual([]);
  });

  it('really reads the app', () => {
    expect(files().length).toBeGreaterThan(500);
  });
});
