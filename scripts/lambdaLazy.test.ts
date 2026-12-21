/**
 * The Lambda bundle's lazily loaded packages (scripts/lambdaLazy.ts): the rules, then the real thing — each package
 * built the way the deploy builds it, imported through the plugin by a small bundle that uses it the way the app
 * does, run in its own Node process, and checked to load each package only when it is first used.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAZY_PACKAGES, LEFT_OUT, buildLazyPackages, exactly, exportShape, kindOf, lazyFileName, lazyPackagesPlugin, shimSource } from './lambdaLazy.ts';
import { EXTERNAL } from './lambda-deploy.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const RUNTIME = path.join(ROOT, 'src/lambda/lazyPackage.ts');

describe('what a package exports', () => {
  it('sorts each export into function, object or plain value', () => {
    expect([kindOf(() => 1), kindOf(class {}), kindOf({}), kindOf([]), kindOf(null), kindOf('1'), kindOf(undefined)])
      .toEqual(['function', 'function', 'object', 'object', 'value', 'value', 'value']);
  });

  it('reads a CommonJS package: its keys are the named exports and the whole module is the default', () => {
    expect(exportShape({ read: () => 1, utils: {}, version: '0.18.5', count: 3, on: true, nothing: null, gone: undefined, sym: Symbol('x'), big: 10n }))
      .toEqual({
        named: [
          { name: 'read', kind: 'function' }, { name: 'utils', kind: 'object' }, { name: 'version', kind: 'value', value: '0.18.5' },
          { name: 'count', kind: 'value', value: 3 }, { name: 'on', kind: 'value', value: true }, { name: 'nothing', kind: 'value', value: null }
        ],
        defaultKind: 'object'
      });
  });

  it('reads a package compiled from ESM: `default` is its default, and neither it nor __esModule is a named export', () => {
    class Client {}
    expect(exportShape({ __esModule: true, default: Client, Client })).toEqual({ named: [{ name: 'Client', kind: 'function' }], defaultKind: 'function' });
  });

  it('a function module (module.exports = fn) has a function default; nothing at all is an empty object', () => {
    const fn = Object.assign(() => 1, { helper: () => 2 });
    expect(exportShape(fn)).toEqual({ named: [{ name: 'helper', kind: 'function' }], defaultKind: 'function' });
    expect(exportShape(undefined)).toEqual({ named: [], defaultKind: 'value' });
  });

  it('names each built file plainly', () => {
    expect(LAZY_PACKAGES.map((p) => lazyFileName(p.name))).toEqual(['xlsx.cjs', 'pdf-lib.cjs', 'anthropic-ai__sdk.cjs', 'nodemailer.cjs', 'cloudinary.cjs', 'socket.io.cjs']);
  });

  it('matches a package name exactly, never a sub-path or a longer name', () => {
    const re = exactly(['socket.io', '@anthropic-ai/sdk']);
    expect(['socket.io', '@anthropic-ai/sdk'].map((n) => re.test(n))).toEqual([true, true]);
    expect(['socket.io-client', 'socketxio', '@anthropic-ai/sdk/resources', 'x/socket.io'].map((n) => re.test(n))).toEqual([false, false, false, false]);
  });
});

describe('the stand-in module', () => {
  const src = shimSource('@anthropic-ai/sdk', { named: [{ name: 'Client', kind: 'function' }, { name: 'enums', kind: 'object' }, { name: 'class', kind: 'value', value: 'x' }], defaultKind: 'function' }, '/r/lazyPackage.ts');

  it('loads its own file through the run-time helper, from the bundle\'s place', () => {
    expect(src).toContain('import { lazyPackage } from "/r/lazyPackage.ts";');
    expect(src).toContain('lazyPackage("anthropic-ai__sdk.cjs", import.meta.url)');
  });

  it('has one pure binding per export, named with a string (so even a reserved word works), and the default', () => {
    expect(src).toContain('const e0 = /* @__PURE__ */ p.fn("Client");\nexport { e0 as "Client" };');
    expect(src).toContain('const e1 = /* @__PURE__ */ p.obj("enums");');
    expect(src).toContain('const e2 = "x";\nexport { e2 as "class" };');
    expect(src).toContain('const d = /* @__PURE__ */ p.defaultFn();\nexport { d as default };');
  });

  it('has no default when the package\'s default is a plain value, and an object one otherwise', () => {
    expect(shimSource('x', { named: [], defaultKind: 'value' }, '/r.ts')).not.toContain('default');
    expect(shimSource('x', { named: [], defaultKind: 'object' }, '/r.ts')).toContain('p.defaultObj()');
  });
});

let work = '';
const run = (file: string, env: Record<string, string> = {}) => execFileSync(process.execPath, [file], { env: { PATH: process.env.PATH ?? '', ...env }, timeout: 60_000, encoding: 'utf8' });

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-lazy-test-'));
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ type: 'module' }));
  const shapes = await buildLazyPackages(work, ROOT, EXTERNAL);
  const { build } = await import('esbuild');
  // Each package used the way the app uses it, after a check that nothing was loaded at start.
  const entry = `
    import { createRequire } from 'node:module';
    import * as XLSX from 'xlsx';
    import { read, utils } from 'xlsx';
    import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
    import Anthropic from '@anthropic-ai/sdk';
    import nodemailer from 'nodemailer';
    import { v2 as cloudinary } from 'cloudinary';
    import { Server } from 'socket.io';
    const req = createRequire(import.meta.url);
    const loaded = () => Object.keys(req.cache).filter((k) => k.includes('/lazy/')).map((k) => k.split('/lazy/')[1]).sort();
    const out = { atStart: loaded() };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ a: 1, b: 'two' }]), 'S');
    const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
    out.xlsx = utils.sheet_to_json(read(bytes, { type: 'buffer' }).Sheets.S);
    out.afterXlsx = loaded();
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText('hi', { font, size: 10, color: rgb(0.1, 0.2, 0.3) });
    out.pdfPages = (await PDFDocument.load(await doc.save())).getPageCount();
    const client = new Anthropic({ apiKey: 'sk-test' });
    out.anthropic = [client instanceof Anthropic, typeof client.beta.messages.create, new Anthropic.APIError(500, {}, 'x', new Headers()) instanceof Anthropic.APIError];
    const sent = await nodemailer.createTransport({ jsonTransport: true }).sendMail({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' });
    out.mail = JSON.parse(sent.message).subject;
    cloudinary.config({ cloud_name: 'demo', api_key: 'k', api_secret: 's', secure: true });
    out.cloudinary = cloudinary.url('sample.jpg');
    const io = new Server(); // no HTTP server: nothing listens
    out.socketIo = [io instanceof Server, typeof io.emit, io.of('/').name];
    out.atEnd = loaded();
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  `;
  await build({
    stdin: { contents: entry, resolveDir: ROOT, sourcefile: 'lazy-entry.mjs', loader: 'js' },
    outfile: path.join(work, 'index.mjs'), bundle: true, platform: 'node', target: 'node24', format: 'esm',
    banner: { js: "import { createRequire as __lambdaRequire } from 'node:module'; const require = __lambdaRequire(import.meta.url);" },
    external: EXTERNAL, plugins: [lazyPackagesPlugin(shapes, RUNTIME, ROOT)], logLevel: 'error'
  });
  // And one that reaches for PGlite, which the Lambda bundle leaves out.
  await build({
    stdin: { contents: "const { PGlite } = await import('@electric-sql/pglite'); console.log(PGlite);", resolveDir: ROOT, sourcefile: 'pglite-entry.mjs', loader: 'js' },
    outfile: path.join(work, 'pglite.mjs'), bundle: true, platform: 'node', target: 'node24', format: 'esm',
    external: EXTERNAL, plugins: [lazyPackagesPlugin(new Map(), RUNTIME, ROOT)], logLevel: 'error'
  });
}, 180_000);

afterAll(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

describe('each package, built and used through a bundle', () => {
  it('builds one file per package, and nothing else in lazy/ but their maps', () => {
    const files = fs.readdirSync(path.join(work, 'lazy')).sort();
    const want = LAZY_PACKAGES.map((p) => lazyFileName(p.name));
    expect(files.filter((f) => f.endsWith('.cjs')).sort()).toEqual([...want].sort());
    expect(files.filter((f) => !f.endsWith('.cjs')).every((f) => f.endsWith('.cjs.map'))).toBe(true);
  });

  it('loads nothing at start, each package on its first use, and every use works', () => {
    const out = JSON.parse(run(path.join(work, 'index.mjs')));
    expect(out.atStart).toEqual([]);
    expect(out.afterXlsx).toEqual(['xlsx.cjs']);
    expect(out.xlsx).toEqual([{ a: 1, b: 'two' }]);
    expect(out.pdfPages).toBe(1);
    expect(out.anthropic).toEqual([true, 'function', true]);
    expect(out.mail).toBe('s');
    expect(out.cloudinary).toMatch(/^https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/sample\.jpg(\?|$)/);
    expect(out.socketIo).toEqual([true, 'function', '/']);
    expect(out.atEnd).toEqual(LAZY_PACKAGES.map((p) => lazyFileName(p.name)).sort());
  });

  it('a left-out package says why, and only when something reaches for it', () => {
    expect(LEFT_OUT).toContain('@electric-sql/pglite');
    expect(() => execFileSync(process.execPath, [path.join(work, 'pglite.mjs')], { env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8', stdio: 'pipe' }))
      .toThrow(/@electric-sql\/pglite is for tests and local runs; the Lambda bundle leaves it out/);
  });
});
