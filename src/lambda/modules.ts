/**
 * Which Lambda function serves which part of the API — the one place that says so.
 *
 * Design (MIGRATION_NOTES.md §5, "Architecture confirmed 2026-12-05"): every function is the
 * same bundle (the whole Express app); what differs is the settings and the routes API
 * Gateway sends it. So a path in the wrong function still answers correctly; the grouping
 * is about isolation (a burst of receipt scans can't starve Delivery), cold starts (traffic
 * is small, so few warm pools beats many cold ones) and per-function limits.
 *
 *   moduleFor('/api/deliveries/3')   → 'ops'
 *   routesFor('files')               → ['/api/team-files', …]   (API Gateway routes, infra reads this)
 *   forwardSpec(waveRoutes)          → '/api/permits,/api/products,…' (Render's LAMBDA_ROUTES)
 *
 * A path matches by prefix on a `/` boundary ('/api/customer' never matches '/api/customers');
 * the longest prefix wins, so '/api/card-receipts/scan' (heavy) beats '/api/card-receipts' (ops).
 * Anything not listed goes to DEFAULT_MODULE. `modules.test.ts` fails when a new top-level
 * `/api/<name>` appears in the server and nobody decided where it goes.
 */

import { LAMBDA_POOL } from '../db/poolSize.ts';

export type ModuleName = 'auth' | 'sales' | 'ops' | 'heavy' | 'public' | 'files' | 'permits';

/**
 * Warm instances for part of the week. The infra turns them on at `from` and off at `to` on `days`, on
 * `timezone`'s clock (Application Auto Scaling scheduled actions on the `live` alias).
 */
export type WarmHours = { instances: number; days: string; from: string; to: string; timezone: string };

/**
 * Working hours, 2026-12-07: Mon–Fri, 3:45 AM–6:00 PM Pacific = from 15 minutes before 7 AM at the earliest
 * branch (Atlanta, Eastern) to 6 PM at the latest (Seattle / Kent). A warm instance costs about $5 a month
 * per GB at these hours, so a wider window is cheaper than a rep's first click being slow.
 */
export const WORKING_HOURS = { days: 'MON-FRI', from: '03:45', to: '18:00', timezone: 'America/Los_Angeles' } as const;

export type ModuleSpec = {
  /** What the function is for, in a line (shown in the infra config and alarms). */
  about: string;
  memoryMb: number;
  /** API Gateway's own limit is 30 s; a function the API calls is kept under it. */
  timeoutSeconds: number;
  /** Instances kept warm all day (provisioned concurrency); 0 = none. Only the staff session checks (auth) earn it. */
  provisioned: number;
  /** Instances kept warm only during working hours (scheduled provisioned concurrency); absent = none. */
  warmHours?: WarmHours;
  /** Cap on concurrent runs, so a burst can't use every RDS connection (null = share the account's pool). */
  reservedConcurrency: number | null;
  /** Path prefixes (always start with /api). */
  prefixes: readonly string[];
};

/**
 * RDS `t4g.small` allows roughly 170 connections (memory / 9.5 MB, minus what RDS keeps). EVERY Lambda
 * function — the API modules below and the two workers (jobs, realtime) — runs the same bundle with a
 * pool of `LAMBDA_POOL` connections (src/db/poolSize.ts: three, because a transaction that reads through
 * the pool while it holds a connection needs more than one). So the worst case is
 *
 *   (sum of the API modules' reservedConcurrency + WORKER_CONCURRENCY) × LAMBDA_POOL + HEADROOM_CONNECTIONS
 *
 * and `modules.test.ts` holds it under this. Raise the instance (or turn on RDS Proxy) before raising a
 * limit past it; changing LAMBDA_POOL moves the budget by itself.
 */
export const RDS_CONNECTION_BUDGET = 170;
/** Connections kept free for a person's psql, a migration and the console. */
export const HEADROOM_CONNECTIONS = 10;

/**
 * Cap on concurrent runs of the two functions that are not API modules (scripts/lambda-infra-config.ts
 * writes them into the infra config). A realtime frame takes milliseconds, so 4 at once is plenty for
 * the ~200 tabs (each sends one "active" frame a minute); the jobs function runs a few jobs at a time.
 *
 * 2026-12-07: realtime 8 → 4 and public / files one lower each (their 72-hour peaks were 3 of 5 and
 * 2 of 4) moved sales from 12 to 18 runs. The total is 163 of 170 connections, as before. At 12, a Dashboard opening (a dozen calls at once,
 * most of them cold starts) was throttled: 4 refused in one minute at 9:45 AM Pacific on 2026-12-07.
 * More than this needs a bigger RDS instance or RDS Proxy, not another trade.
 *
 * 2026-12-20: jobs 4 → 6, the last of the spare room (total 169 of 170, the 10 headroom still inside it). Reason: Refresh on
 * the Permits page starts one `permit-source` run per source (29) at once; at 4 the rest were refused and retried by Lambda (160
 * throttles in two minutes). They finished, but a wider cap shortens the wait. 7 or more fails modules.test.ts: RDS Proxy first.
 */
export const WORKER_CONCURRENCY = { jobs: 6, realtime: 4 } as const;

export const DEFAULT_MODULE: ModuleName = 'sales';

/**
 * A full vCPU (2026-12-08). Lambda gives CPU in proportion to memory: 1024 MB is about 0.6 of a core, 512 MB
 * about 0.3. These functions are CPU-bound where it shows — loading the 10 MB bundle on a cold start, JSON for
 * the Dashboard's lists, argon2id at sign-in — so a request finishes sooner and costs about the same per call;
 * the kept-warm instances cost more (about $30 a month more for the eight). Lower it again here if the timing
 * log (`filter t = "req"`) shows no gain.
 */
export const ONE_VCPU_MB = 1769;

export const MODULES: Record<ModuleName, ModuleSpec> = {
  auth: {
    about: 'Sign-in (staff and website customers), first password, users, roles, locations, the signed-in person\'s own settings',
    memoryMb: ONE_VCPU_MB, timeoutSeconds: 15, provisioned: 1, reservedConcurrency: 5,
    prefixes: [
      '/api/auth', '/api/user', '/api/nav-order',
      // The sign-in itself (2026-12-08): it lived in public with no warm instance, so the first sign-in after a quiet
      // spell took 6-12 s. Here it has the warm instance all day and a full vCPU for the password check. The longest
      // prefix wins, so /api/customer/register stays in public.
      '/api/customer/login', '/api/customer/me', '/api/customer/logout',
      '/api/admin/users', '/api/admin/roles', '/api/admin/locations'
    ]
  },
  sales: {
    about: 'Customers, visits, resources, calendar, dashboard, goals, visit schedule, route planner, leads, tracking, push (also where anything unlisted lands)',
    memoryMb: ONE_VCPU_MB, timeoutSeconds: 29, provisioned: 0, reservedConcurrency: 18,
    // A Dashboard opening is about a dozen calls at once; most land on sales.
    warmHours: { instances: 2, ...WORKING_HOURS },
    prefixes: [
      '/api/customers', '/api/schedule', '/api/calendar', '/api/dashboard', '/api/sales-goals',
      '/api/visit-cadence', '/api/visit-locations', '/api/visit-types', '/api/resource-types',
      '/api/resource-families', '/api/sales-resources', '/api/salesreps', '/api/geocode',
      '/api/location-tracking', '/api/push-devices', '/api/push-send', '/api/email-log', '/api/weekly-reports', '/api/project-leads'
    ]
  },
  ops: {
    about: 'Deliveries, Daily Report, payments, lost sales, check-in, holds, inventory, purchasing, suppliers, accounting, card receipts',
    memoryMb: ONE_VCPU_MB, timeoutSeconds: 29, provisioned: 0, reservedConcurrency: 8,
    warmHours: { instances: 1, ...WORKING_HOURS },
    prefixes: [
      '/api/deliveries', '/api/delivery-columns', '/api/trucks', '/api/daily-reports',
      '/api/payments-received', '/api/lost-sales', '/api/checkin', '/api/holds', '/api/suppliers',
      '/api/purchasing', '/api/accounting', '/api/card-receipts', '/api/admin/products'
    ]
  },
  heavy: {
    about: 'Exports, imports, receipt reading and the voice assistant: big memory, nothing else waits behind them',
    memoryMb: 3008, timeoutSeconds: 29, provisioned: 0, reservedConcurrency: 3,
    prefixes: [
      '/api/card-receipts/scan', '/api/card-receipts/statements', '/api/card-receipts/expenses/export',
      '/api/inventory-analysis', '/api/assistant',
      '/api/admin/customers/import', '/api/customers/import', '/api/customers/sales/import', '/api/customers/sales/preview',
      '/api/project-leads/import', '/api/sales-goals/sales'
    ]
  },
  public: {
    about: 'The public website: products, colours, contact form, website-customer sign-in, the supplier portal',
    memoryMb: 512, timeoutSeconds: 15, provisioned: 0, reservedConcurrency: 4,
    // No warm instance (owner, 2026-12-08): sign-in moved to auth, so nothing here is on the path to the first screen.
    prefixes: [
      '/api/products', '/api/easy-stones-colors', '/api/crossover-sheet', '/api/contact',
      '/api/customer', '/api/supplier-portal'
    ]
  },
  files: {
    about: 'Team Files, receipt files and signed upload links (the bytes themselves go browser → S3)',
    memoryMb: 1024, timeoutSeconds: 29, provisioned: 0, reservedConcurrency: 3,
    prefixes: ['/api/team-files', '/api/sales-dashboard', '/api/upload', '/api/uploads', '/api/card-receipts/files']
  },
  permits: {
    about: 'Permits (reads); the daily pulls run in the jobs function',
    memoryMb: 1024, timeoutSeconds: 29, provisioned: 0, reservedConcurrency: 2,
    prefixes: ['/api/permits']
  }
};

/**
 * Top-level `/api/<name>` the server answers that deliberately fall to DEFAULT_MODULE, or that
 * belong to no function (`modules.test.ts` reads this): health is on every function, the relay is
 * Render-only, and the two old admin leftovers are listed so nobody mistakes them for forgotten routes.
 */
export const UNMAPPED_OK: readonly string[] = [
  'health', 'internal', 'admin', 'debug', 'migrate-collection'
];

const ALL_PREFIXES: ReadonlyArray<{ prefix: string; module: ModuleName }> = (Object.entries(MODULES) as Array<[ModuleName, ModuleSpec]>)
  .flatMap(([module, spec]) => spec.prefixes.map((prefix) => ({ prefix, module })))
  .sort((a, b) => b.prefix.length - a.prefix.length);

const bare = (path: string) => {
  const at = path.search(/[?#]/);
  return at === -1 ? path : path.slice(0, at);
};

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The function that serves this path (query string ignored); DEFAULT_MODULE when nothing matches. */
export function moduleFor(path: string): ModuleName {
  const p = bare(path);
  return ALL_PREFIXES.find((e) => under(p, e.prefix))?.module ?? DEFAULT_MODULE;
}

/** True when a prefix names this module explicitly (not just by default). */
export function isListed(path: string): boolean {
  const p = bare(path);
  return ALL_PREFIXES.some((e) => under(p, e.prefix));
}

/** The prefixes API Gateway sends to this function. The default module also takes the catch-all (see `catchAllModule`). */
export const routesFor = (module: ModuleName): readonly string[] => MODULES[module].prefixes;

/** The function behind API Gateway's `ANY /api/{proxy+}`, so a route nobody listed still answers. */
export const catchAllModule = (): ModuleName => DEFAULT_MODULE;

export const MODULE_NAMES = Object.keys(MODULES) as ModuleName[];

export function isModuleName(value: unknown): value is ModuleName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODULES, value);
}

/**
 * Rollout waves: what `LAMBDA_ROUTES` on Render holds at each stage (cumulative). A wave
 * only ever adds prefixes, so moving back is removing them. `!` entries stay on Render
 * inside a prefix (none now: Permits' refresh moved 2026-12-20 and the online list 2026-12-20, see below; the syntax stays for a future one).
 * Wave 4 holds sign-in last: the one place a mistake locks everybody out.
 */
export const WAVES: ReadonlyArray<{ wave: number; name: string; add: readonly string[] }> = [
  { wave: 1, name: 'Reads and low risk', add: [
    '/api/permits', '/api/products', '/api/easy-stones-colors', '/api/crossover-sheet',
    '/api/contact', '/api/team-files', '/api/sales-dashboard', '/api/uploads', '/api/dashboard', '/api/geocode'
  ] },
  { wave: 2, name: 'Sales', add: [
    '/api/customers', '/api/schedule', '/api/calendar', '/api/sales-goals', '/api/visit-cadence', '/api/visit-locations',
    '/api/visit-types', '/api/resource-types', '/api/resource-families', '/api/sales-resources', '/api/salesreps',
    '/api/location-tracking', '/api/push-devices', '/api/push-send', '/api/email-log', '/api/weekly-reports', '/api/project-leads', '/api/assistant'
  ] },
  { wave: 3, name: 'Operations', add: [
    '/api/deliveries', '/api/delivery-columns', '/api/trucks', '/api/payments-received', '/api/lost-sales', '/api/checkin',
    '/api/holds', '/api/suppliers', '/api/supplier-portal', '/api/purchasing', '/api/inventory-analysis', '/api/accounting',
    '/api/card-receipts', '/api/admin/products'
  ] },
  { wave: 4, name: 'Daily Report, then sign-in and users', add: [
    '/api/daily-reports', '/api/customer', '/api/auth', '/api/user', '/api/nav-order',
    // The online list (`GET /api/admin/users/presence`) is forwarded too: with REALTIME_MODE websocket or both, a Lambda reads the
    // tabs the WebSocket API keeps in Postgres (`onlineNow` in server.ts). With REALTIME_MODE=socketio it would answer an empty
    // list, so keep it on Render (`!/api/admin/users/presence`) in that mode.
    '/api/admin/users', '/api/admin/roles', '/api/admin/locations'
  ] }
];

/** `LAMBDA_ROUTES` for everything up to and including `wave` (0 = nothing). */
export function forwardSpec(wave: number): string {
  return WAVES.filter((w) => w.wave <= wave).flatMap((w) => w.add).join(',');
}

/** Worst-case Postgres connections if every function runs at its cap with a full pool (what `modules.test.ts` checks). */
export function connectionDemand(pool: number = LAMBDA_POOL) {
  const api = MODULE_NAMES.reduce((sum, n) => sum + (MODULES[n].reservedConcurrency ?? 0), 0);
  const workers = WORKER_CONCURRENCY.jobs + WORKER_CONCURRENCY.realtime;
  return { api: api * pool, workers: workers * pool, headroom: HEADROOM_CONNECTIONS, total: (api + workers) * pool + HEADROOM_CONNECTIONS, limit: RDS_CONNECTION_BUDGET };
}
