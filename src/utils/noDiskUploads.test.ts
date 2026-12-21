/**
 * Every uploaded file goes to the file store (S3 behind CloudFront; src/services/fileStore.ts). On 2026-12-20 every PDF
 * in Team Files turned out to be unreachable: the route wrote it to the server's `public/uploads` disk, which every
 * Render deploy wipes and a Lambda can't write to, and kept a relative `/uploads/…` address. This test reads the
 * server's own source and fails when a new place writes uploads to disk, or talks to Cloudinary directly.
 *
 * Left on purpose: the three local-dev fallbacks below. Each must refuse in production (`mustStoreFiles()`), so a store
 * that is missing there is an error, never a file on a disk that disappears.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..');
const ROOT = join(SRC, '..');
/** Client code never writes server files. The store itself and the one-off Cloudinary → S3 mover may name the old places. */
const SKIP_DIRS = new Set(['node_modules', 'testing', 'features', 'components', 'pages', 'api', 'hooks', 'context', 'assets']);
const MAY_TALK_TO_CLOUDINARY = new Set(['services/fileStore.ts', 'services/cloudinaryToS3.ts']);
/** Paths are relative to src/. */
const DEV_FALLBACKS = new Set(['routes/teamFiles.ts', 'routes/deliveries.ts', '../server.ts']);

const DISK_WRITE = /\b(?:fs|promises)\.(?:writeFile|writeFileSync|createWriteStream|appendFile|copyFile|cp|mkdir)\b|diskStorage|public\/uploads|'uploads'\s*,/;
const CLOUDINARY = /from ['"]cloudinary['"]|cloudinary\.(?:uploader|v2)\b/;

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sourceFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });

const files = [...sourceFiles(SRC), join(ROOT, 'server.ts')];
const codeLines = (file: string) => readFileSync(file, 'utf8').split('\n').map((text, i) => ({ text, n: i + 1 }))
  .filter(({ text }) => !/^\s*(\/\/|\*|\/\*)/.test(text));

describe('uploads go to the file store, never the server disk', () => {
  it('reads the server source', () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it('writes no file to disk outside the listed local-dev fallbacks', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file);
      if (DEV_FALLBACKS.has(rel)) continue;
      for (const { text, n } of codeLines(file)) if (DISK_WRITE.test(text)) hits.push(`${rel}:${n}: ${text.trim()}`);
    }
    expect(hits).toEqual([]);
  });

  it('refuses the disk in production in each listed fallback', () => {
    for (const rel of DEV_FALLBACKS) {
      expect(readFileSync(join(SRC, rel), 'utf8'), `${rel} must call mustStoreFiles() before writing to disk`).toContain('mustStoreFiles()');
    }
  });

  it('talks to Cloudinary only through the file store', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file);
      if (MAY_TALK_TO_CLOUDINARY.has(rel)) continue;
      for (const { text, n } of codeLines(file)) if (CLOUDINARY.test(text)) hits.push(`${rel}:${n}: ${text.trim()}`);
    }
    expect(hits).toEqual([]);
  });
});
