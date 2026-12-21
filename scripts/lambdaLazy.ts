/**
 * The Lambda bundle's lazily loaded packages (2026-12-21; the run-time half is src/lambda/lazyPackage.ts).
 *
 * A cold start evaluates the whole bundle before the first request. These packages are big and each is
 * needed by a few routes only, so `scripts/lambda-deploy.ts` builds each one into `lazy/<name>.cjs` beside
 * `index.mjs`, and in the bundle every `import … from '<package>'` becomes a small module of the same
 * exports that `require`s the real one the first time any of them is used. Measured on a local build
 * (2026-12-21, scripts/lambda-coldstart.ts): these six were about half of the bundle's start-up time.
 *
 * The exports are read from the package itself at build time (`exportShape`), so a package update that adds
 * or renames an export is picked up, and an import of a name it no longer has fails the build, as before.
 * A package belongs here only if nothing calls into it while the server loads (a top-level `new X()` or
 * `X.y` would load it at once, which is correct but saves nothing: `lambda-bundle.test.ts` checks).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'esbuild';

export const LAZY_PACKAGES: ReadonlyArray<{ name: string; why: string }> = [
  { name: 'xlsx', why: 'spreadsheets: imports and exports (1.3 MB, and it builds its code-page tables at load)' },
  { name: 'pdf-lib', why: 'the PDFs we write: Daily Report, hold letter, check-in log, permits list' },
  { name: '@anthropic-ai/sdk', why: 'receipt reading and the voice assistant' },
  { name: 'nodemailer', why: 'sending an email' },
  { name: 'cloudinary', why: 'old Cloudinary files (deletes and reads)' },
  { name: 'socket.io', why: 'Render only: a Lambda never opens a Socket.IO server' }
];

/** PGlite is the test database (src/db/client.ts opens it for a `pglite:` URL); a Lambda never does, so the bundle leaves it out. */
export const LEFT_OUT = ['@electric-sql/pglite', 'drizzle-orm/pglite', 'drizzle-orm/pglite/migrator'] as const;

export type ExportKind = 'function' | 'object' | 'value';
export type NamedExport = { name: string; kind: ExportKind; value?: string | number | boolean | null };
export type ExportShape = { named: NamedExport[]; defaultKind: ExportKind };

export function kindOf(value: unknown): ExportKind {
  if (typeof value === 'function') return 'function';
  return value !== null && typeof value === 'object' ? 'object' : 'value';
}

const isPlain = (v: unknown): v is string | number | boolean | null =>
  v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/**
 * What `import` sees of a CommonJS package: its own keys as named exports, and as default its `default` when it
 * was compiled from ESM (`__esModule`), else the whole object. A plain value (a version string) is kept as it is;
 * anything else that isn't a function or an object (undefined, a symbol) is left out — importing it fails the build.
 */
export function exportShape(mod: unknown): ExportShape {
  const m = (mod ?? {}) as Record<string, unknown>;
  const named: NamedExport[] = [];
  for (const name of Object.keys(m)) {
    if (name === 'default' || name === '__esModule') continue;
    const value = m[name];
    const kind = kindOf(value);
    if (kind !== 'value') named.push({ name, kind });
    else if (isPlain(value)) named.push({ name, kind, value });
  }
  const byDefault = m.__esModule ? m.default : mod;
  return { named, defaultKind: kindOf(byDefault) };
}

/** `@anthropic-ai/sdk` → `anthropic-ai__sdk.cjs` (a plain file name in `lazy/`). */
export function lazyFileName(pkg: string): string {
  return `${pkg.replace(/^@/, '').replace(/[^a-zA-Z0-9._-]+/g, '__')}.cjs`;
}

/**
 * The module that stands in for `pkg` in the bundle. Every export is a separate binding (marked pure, so the
 * ones nobody imports are dropped) and named with a string, so a name that isn't a JS identifier still works.
 */
export function shimSource(pkg: string, shape: ExportShape, runtimeFile: string): string {
  const lines = [
    `import { lazyPackage } from ${JSON.stringify(runtimeFile)};`,
    `const p = lazyPackage(${JSON.stringify(lazyFileName(pkg))}, import.meta.url);`
  ];
  shape.named.forEach((e, i) => {
    const value = e.kind === 'function' ? `/* @__PURE__ */ p.fn(${JSON.stringify(e.name)})`
      : e.kind === 'object' ? `/* @__PURE__ */ p.obj(${JSON.stringify(e.name)})`
        : JSON.stringify(e.value);
    lines.push(`const e${i} = ${value};`, `export { e${i} as ${JSON.stringify(e.name)} };`);
  });
  if (shape.defaultKind !== 'value') {
    lines.push(`const d = /* @__PURE__ */ p.${shape.defaultKind === 'function' ? 'defaultFn' : 'defaultObj'}();`, 'export { d as default };');
  }
  return `${lines.join('\n')}\n`;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export const exactly = (names: readonly string[]) => new RegExp(`^(${names.map(escape).join('|')})$`);

/** Replaces each lazy package with its stand-in, and each left-out one with a module that says why if it is ever loaded. */
export function lazyPackagesPlugin(shapes: ReadonlyMap<string, ExportShape>, runtimeFile: string, root: string): Plugin {
  return {
    name: 'lazy-packages',
    setup(b) {
      if (shapes.size) {
        b.onResolve({ filter: exactly([...shapes.keys()]) }, (a) => ({ path: a.path, namespace: 'lazy-package' }));
        b.onLoad({ filter: /.*/, namespace: 'lazy-package' }, (a) => ({ contents: shimSource(a.path, shapes.get(a.path)!, runtimeFile), loader: 'js', resolveDir: root }));
      }
      b.onResolve({ filter: exactly(LEFT_OUT) }, (a) => ({ path: a.path, namespace: 'left-out' }));
      b.onLoad({ filter: /.*/, namespace: 'left-out' }, (a) => ({
        contents: `throw new Error(${JSON.stringify(`${a.path} is for tests and local runs; the Lambda bundle leaves it out (scripts/lambdaLazy.ts).`)});\nexport {};\n`,
        loader: 'js'
      }));
    }
  };
}

/**
 * Builds each package to `<outDir>/lazy/<name>.cjs` and reads its exports. Returns the shapes for the plugin.
 * `external` is the bundle's own list (native and optional add-ons stay out of these files too).
 */
export async function buildLazyPackages(outDir: string, root: string, external: readonly string[], packages: readonly string[] = LAZY_PACKAGES.map((p) => p.name)): Promise<Map<string, ExportShape>> {
  const { build } = await import('esbuild');
  const requireFromRoot = createRequire(path.join(root, 'package.json'));
  const shapes = new Map<string, ExportShape>();
  fs.mkdirSync(path.join(outDir, 'lazy'), { recursive: true });
  for (const pkg of packages) {
    shapes.set(pkg, exportShape(requireFromRoot(pkg)));
    await build({
      stdin: { contents: `module.exports = require(${JSON.stringify(pkg)});`, resolveDir: root, sourcefile: `lazy:${pkg}`, loader: 'js' },
      outfile: path.join(outDir, 'lazy', lazyFileName(pkg)),
      bundle: true, platform: 'node', target: 'node24', format: 'cjs',
      sourcemap: 'external', minifyWhitespace: true, minifySyntax: true, legalComments: 'none',
      external: [...external], logLevel: 'warning'
    });
  }
  return shapes;
}
