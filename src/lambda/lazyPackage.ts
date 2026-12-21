/**
 * A package that the Lambda bundle loads on first use instead of at the cold start (2026-12-21).
 *
 * Why: every API function is the same bundle, and Node evaluates the whole bundle before the first
 * request. A few big packages (the spreadsheet reader, the PDF writer, the Anthropic SDK, the mailer,
 * Cloudinary, Socket.IO) are each needed by a handful of routes but cost every cold start their parse and
 * set-up time. The deploy (scripts/lambdaLazy.ts) builds each of them into its own `lazy/<name>.cjs` beside
 * `index.mjs` and replaces `import … from '<package>'` in the bundle with a small module made from the
 * functions here. Nothing in the app changes: `XLSX.read(…)`, `new Anthropic(…)`, `StandardFonts.Helvetica`
 * all work as before, and the first such use `require`s the real package (a few tens of ms, once per instance).
 *
 *   lazyPackage('xlsx.cjs', import.meta.url).fn('read')    a function or class export (call, new, statics, instanceof)
 *   lazyPackage(…).obj('utils')                            an object export (its properties)
 *   lazyPackage(…).defaultFn() / .defaultObj()             the package's default export, as Node / esbuild see it
 *
 * Only for the Lambda bundle; Render and the tests import the real packages.
 */
import { createRequire } from 'node:module';

type Real = Record<PropertyKey, unknown> & ((...args: unknown[]) => unknown);
type Getter = () => unknown;

const realOf = (get: Getter) => get() as Real;

/** A key the proxy's own target has and can't let go of (a function's `prototype`): reported with the target's shape. */
function fixedDescriptor(target: object, key: PropertyKey, real: object): PropertyDescriptor | undefined {
  const own = Reflect.getOwnPropertyDescriptor(target, key);
  if (!own || own.configurable) return undefined;
  return { ...own, value: Reflect.get(real, key) };
}

/** Every own key of the real value, plus the target's non-configurable ones (a Proxy must report those). */
function keysOf(target: object, real: object): Array<string | symbol> {
  const keys = new Set<string | symbol>(Reflect.ownKeys(real));
  for (const key of Reflect.ownKeys(target)) {
    if (!Reflect.getOwnPropertyDescriptor(target, key)?.configurable) keys.add(key);
  }
  return [...keys];
}

/** The real value's own property, made configurable (a Proxy may not report a fixed property its target lacks). */
function descriptorOf(target: object, key: PropertyKey, real: object): PropertyDescriptor | undefined {
  const fixed = fixedDescriptor(target, key, real);
  if (fixed) return fixed;
  const desc = Reflect.getOwnPropertyDescriptor(real, key);
  return desc ? { ...desc, configurable: true } : undefined;
}

/** Stands for an exported function or class: calling it, `new`, its statics and `instanceof` all reach the real one. */
export function lazyFunction(get: Getter): unknown {
  const proxy: object = new Proxy(function lazyExport() { /* never runs: every trap forwards */ }, {
    apply: (_t, self, args) => Reflect.apply(realOf(get), self, args),
    // `new Proxy(…)` passes the proxy as new.target; the real class must be, so the instance gets the real prototype.
    construct: (_t, args, newTarget) => Reflect.construct(realOf(get), args, newTarget === proxy ? realOf(get) : newTarget) as object,
    get: (_t, key) => { const real = realOf(get); return Reflect.get(real, key, real); },
    set: (_t, key, value) => Reflect.set(realOf(get), key, value),
    has: (t, key) => Reflect.has(realOf(get), key) || !!fixedDescriptor(t, key, realOf(get)),
    deleteProperty: (_t, key) => Reflect.deleteProperty(realOf(get), key),
    defineProperty: (_t, key, desc) => Reflect.defineProperty(realOf(get), key, desc),
    getPrototypeOf: () => Reflect.getPrototypeOf(realOf(get)),
    ownKeys: (t) => keysOf(t, realOf(get)),
    getOwnPropertyDescriptor: (t, key) => descriptorOf(t, key, realOf(get))
  });
  return proxy;
}

/** Stands for an exported object (a namespace such as `XLSX.utils`, an enum such as `StandardFonts`). */
export function lazyObject(get: Getter): unknown {
  return new Proxy({}, {
    get: (_t, key) => { const real = realOf(get); return Reflect.get(real, key, real); },
    set: (_t, key, value) => Reflect.set(realOf(get), key, value),
    has: (_t, key) => Reflect.has(realOf(get), key),
    deleteProperty: (_t, key) => Reflect.deleteProperty(realOf(get), key),
    defineProperty: (_t, key, desc) => Reflect.defineProperty(realOf(get), key, desc),
    getPrototypeOf: () => Reflect.getPrototypeOf(realOf(get)),
    ownKeys: (t) => keysOf(t, realOf(get)),
    getOwnPropertyDescriptor: (t, key) => descriptorOf(t, key, realOf(get))
  });
}

export type LazyPackage = {
  fn: (name: string) => unknown;
  obj: (name: string) => unknown;
  defaultFn: () => unknown;
  defaultObj: () => unknown;
  /** Whether the real package has been loaded (for the tests and the bundle check). */
  loaded: () => boolean;
};

/**
 * One package built to `lazy/<file>` beside the bundle (`base` is the bundle's own `import.meta.url`).
 * A failed load is not remembered, so the next use tries again (and reports the same error if it persists).
 */
export function lazyPackage(file: string, base: string, load: (id: string) => unknown = createRequire(base)): LazyPackage {
  let real: Record<string, unknown> | undefined;
  const mod = () => (real ??= load(`./lazy/${file}`) as Record<string, unknown>);
  const member = (name: string) => () => mod()[name];
  // What `import x from 'pkg'` gives for a CommonJS package: its `default` when it was compiled from ESM, else the whole thing.
  const byDefault = () => { const m = mod(); return m && m.__esModule ? m.default : m; };
  return {
    fn: (name) => lazyFunction(member(name)),
    obj: (name) => lazyObject(member(name)),
    defaultFn: () => lazyFunction(byDefault),
    defaultObj: () => lazyObject(byDefault),
    loaded: () => real !== undefined
  };
}
