// A package loaded on first use (src/lambda/lazyPackage.ts): nothing is loaded until an export is touched, then
// every way the app uses an export (call, new, statics, instanceof, extends, properties, keys) reaches the real one.
import { describe, expect, it, vi } from 'vitest';
import { lazyFunction, lazyObject, lazyPackage } from './lazyPackage.ts';

class Doc {
  static made = 0;
  static create(name: string) { return new Doc(name); }
  name: string;
  constructor(name: string) { this.name = name; Doc.made++; }
  title() { return `Doc ${this.name}`; }
}
const read = (s: string) => `read:${s}`;
const arrow = () => 'arrow';

/** A CommonJS package as `require` returns it. */
const fakePackage = () => ({ Doc, read, arrow, utils: { join: (a: string[]) => a.join('+'), depth: { level: 2 } }, Fonts: { Helvetica: 'Helvetica' }, version: '1.0.0' });

function loaderFor(mod: unknown) {
  return vi.fn((id: string) => { expect(id).toBe('./lazy/pkg.cjs'); return mod; });
}

describe('lazyPackage: when the real package is loaded', () => {
  it('making the stand-ins loads nothing; the first use loads it once', () => {
    const load = loaderFor(fakePackage());
    const p = lazyPackage('pkg.cjs', 'file:///var/task/index.mjs', load);
    const readFn = p.fn('read') as typeof read;
    const utils = p.obj('utils') as ReturnType<typeof fakePackage>['utils'];
    expect(load).not.toHaveBeenCalled();
    expect(p.loaded()).toBe(false);
    expect(readFn('x')).toBe('read:x');
    expect(utils.join(['a', 'b'])).toBe('a+b');
    expect(load).toHaveBeenCalledTimes(1);
    expect(p.loaded()).toBe(true);
  });

  it('a failed load is not remembered: the next use tries again, and the error reaches the caller', () => {
    let tries = 0;
    const p = lazyPackage('pkg.cjs', 'file:///var/task/index.mjs', () => { if (++tries === 1) throw new Error('Cannot find module ./lazy/pkg.cjs'); return fakePackage(); });
    const readFn = p.fn('read') as typeof read;
    expect(() => readFn('x')).toThrow(/Cannot find module/);
    expect(p.loaded()).toBe(false);
    expect(readFn('y')).toBe('read:y');
    expect(tries).toBe(2);
  });

  it('uses Node\'s own require from the bundle\'s place when no loader is given', () => {
    const p = lazyPackage('missing.cjs', import.meta.url);
    expect(() => (p.fn('x') as () => void)()).toThrow(/missing\.cjs/);
  });
});

describe('a function or class export', () => {
  const p = () => lazyPackage('pkg.cjs', 'file:///x/index.mjs', loaderFor(fakePackage()));

  it('calls through with its arguments and `this`', () => {
    const fn = p().fn('read') as typeof read;
    expect(fn('a')).toBe('read:a');
    const self = { f: lazyFunction(() => function (this: { tag: string }) { return this.tag; }) as () => string, tag: 'me' };
    expect(self.f()).toBe('me');
  });

  it('new makes a real instance: real prototype, instanceof both ways, methods and statics', () => {
    const LazyDoc = p().fn('Doc') as typeof Doc;
    const d = new LazyDoc('a');
    expect(d).toBeInstanceOf(Doc);
    expect(d).toBeInstanceOf(LazyDoc);
    expect(Object.getPrototypeOf(d)).toBe(Doc.prototype);
    expect(d.title()).toBe('Doc a');
    expect(LazyDoc.create('b').title()).toBe('Doc b');
    expect(LazyDoc.prototype).toBe(Doc.prototype);
    expect(LazyDoc.name).toBe('Doc');
  });

  it('a class can extend it, and super() builds through the real class', () => {
    const LazyDoc = p().fn('Doc') as typeof Doc;
    class Report extends LazyDoc { title() { return `Report: ${super.title()}`; } }
    const r = new Report('q');
    expect(r.title()).toBe('Report: Doc q');
    expect(r).toBeInstanceOf(Doc);
    expect(r.name).toBe('q');
  });

  it('statics can be set, checked, deleted and listed', () => {
    const LazyDoc = p().fn('Doc') as typeof Doc & { extra?: number };
    LazyDoc.extra = 7;
    expect((Doc as typeof Doc & { extra?: number }).extra).toBe(7);
    expect('create' in LazyDoc).toBe(true);
    expect(Object.keys(LazyDoc)).toEqual(Object.keys(Doc));
    expect(Reflect.ownKeys(LazyDoc)).toEqual(expect.arrayContaining(['create', 'prototype', 'extra']));
    expect(Object.getOwnPropertyDescriptor(LazyDoc, 'create')).toMatchObject({ value: Doc.create, configurable: true });
    expect(delete LazyDoc.extra).toBe(true);
    expect('extra' in Doc).toBe(false);
    Object.defineProperty(LazyDoc, 'defined', { value: 1, configurable: true });
    expect((Doc as unknown as { defined: number }).defined).toBe(1);
    delete (Doc as unknown as { defined?: number }).defined;
  });

  it('an export with no prototype of its own (an arrow function) still answers every question about it', () => {
    const lazyArrow = p().fn('arrow') as typeof arrow;
    expect(lazyArrow()).toBe('arrow');
    expect('prototype' in lazyArrow).toBe(true); // the stand-in must keep its own fixed `prototype`
    expect(Object.getOwnPropertyDescriptor(lazyArrow, 'prototype')).toMatchObject({ value: undefined, configurable: false });
    expect(Reflect.ownKeys(lazyArrow)).toContain('prototype');
    expect(typeof lazyArrow).toBe('function');
  });

  it('a class whose prototype is fixed (not writable) is still described without breaking the proxy rules', () => {
    const LazyDoc = p().fn('Doc') as typeof Doc;
    expect(Object.getOwnPropertyDescriptor(LazyDoc, 'prototype')).toMatchObject({ value: Doc.prototype, configurable: false, writable: true });
    expect(Object.getPrototypeOf(LazyDoc)).toBe(Object.getPrototypeOf(Doc));
  });
});

describe('an object export', () => {
  const p = () => lazyPackage('pkg.cjs', 'file:///x/index.mjs', loaderFor(fakePackage()));

  it('reads, writes, lists and checks the real object', () => {
    const utils = p().obj('utils') as Record<string, unknown> & { join: (a: string[]) => string; depth: { level: number } };
    expect(typeof utils).toBe('object');
    expect(utils.join(['x', 'y'])).toBe('x+y');
    expect(utils.depth.level).toBe(2);
    expect('join' in utils).toBe(true);
    expect(Object.keys(utils)).toEqual(['join', 'depth']);
    expect({ ...utils }).toMatchObject({ depth: { level: 2 } });
    utils.added = 1;
    expect(utils.added).toBe(1);
    expect(delete utils.added).toBe(true);
    expect('added' in utils).toBe(false);
    Object.defineProperty(utils, 'fixed', { value: 3, configurable: true, enumerable: false });
    expect(utils.fixed).toBe(3);
    expect(Object.getPrototypeOf(utils)).toBe(Object.prototype);
    expect(utils instanceof Object).toBe(true);
  });

  it('an enum reads as its values (StandardFonts.Helvetica)', () => {
    const Fonts = p().obj('Fonts') as { Helvetica: string };
    expect(Fonts.Helvetica).toBe('Helvetica');
    expect(lazyObject(() => ({ a: 1 })) as unknown).toEqual({ a: 1 });
  });
});

describe('the default export', () => {
  it('of a plain CommonJS package is the whole module (nodemailer)', () => {
    const p = lazyPackage('pkg.cjs', 'file:///x/index.mjs', loaderFor({ createTransport: (o: unknown) => ({ o }) }));
    const nodemailer = p.defaultObj() as { createTransport: (o: unknown) => { o: unknown } };
    expect(nodemailer.createTransport({ a: 1 })).toEqual({ o: { a: 1 } });
  });

  it('of a package compiled from ESM is its `default` (the Anthropic SDK\'s class)', () => {
    class Client { static APIError = class extends Error {}; options: unknown; constructor(options: unknown) { this.options = options; } }
    const p = lazyPackage('pkg.cjs', 'file:///x/index.mjs', loaderFor({ __esModule: true, default: Client, Client }));
    const Lazy = p.defaultFn() as typeof Client;
    const c = new Lazy({ apiKey: 'k' });
    expect(c).toBeInstanceOf(Client);
    expect(c.options).toEqual({ apiKey: 'k' });
    expect(new Lazy.APIError('x')).toBeInstanceOf(Client.APIError);
  });
});
