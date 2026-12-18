/**
 * A role's name decides nothing (owner, 2026-12-18): who may see or do something is a switch on the role (Users & Roles),
 * never `role === 'admin'`. This test reads the app's own source and fails if a comparison with a role's name comes back,
 * so renaming a role in Users & Roles can never silently take access away.
 *
 * Left on purpose, listed here so each is a decision and not an accident:
 *   - startupSeeds.ts: hands the switches to the roles that had them by name, once, as a data migration.
 *   - AdminPage.tsx: only the colour of a role's badge in the old Admin page.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const ALLOWED = new Set(['services/startupSeeds.ts', 'pages/AdminPage.tsx']);
const NAMES = '(?:admin|Admin|director|manager|sales_rep|driver|csr|kiosk|accounting)';
const PATTERNS = [
  new RegExp(`\\brole\\)?(?:\\.toLowerCase\\(\\)|\\.trim\\(\\))*\\s*(?:===|!==|==|!=)\\s*['"]${NAMES}['"]`),
  new RegExp(`['"]${NAMES}['"]\\s*(?:===|!==|==|!=)\\s*[\\w.?]*\\brole\\b`),
  new RegExp(`\\[[^\\]]*['"]${NAMES}['"][^\\]]*\\]\\.includes\\([^)]*\\brole\\b`)
];

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'testing' || name === 'node_modules' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });

describe('no role names in access decisions', () => {
  it('finds no comparison with a role\'s name outside the listed exceptions', () => {
    const hits: string[] = [];
    const files = sourceFiles(ROOT);
    expect(files.length).toBeGreaterThan(500); // it really reads the app
    for (const file of files) {
      const rel = relative(ROOT, file);
      if (ALLOWED.has(rel)) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
        if (PATTERNS.some((p) => p.test(line))) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('would catch the patterns it exists for', () => {
    const catches = (line: string) => PATTERNS.some((p) => p.test(line));
    expect(catches("if (user.role === 'admin') return true;")).toBe(true);
    expect(catches("const x = lower(user.role) === 'admin';")).toBe(true);
    expect(catches("['admin', 'director'].includes(user.role || '')")).toBe(true);
    expect(catches("'director' === person.role")).toBe(true);
    expect(catches("String(u.role).toLowerCase() === 'sales_rep'")).toBe(true);
    expect(catches("if (contact.role === 'Primary') return;")).toBe(false);
  });
});
