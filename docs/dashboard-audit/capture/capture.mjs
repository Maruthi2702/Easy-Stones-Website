// Dashboard audit capture: drives the real Dashboard (vite dev server) with a mocked API and synthetic data,
// at each width, takes screenshots, checks horizontal overflow, runs axe, and records the API calls and payloads.
// Usage: node capture.mjs <outDir> [chromiumPath] [axePath]   (dev server on http://127.0.0.1:4175)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import * as F from './fixture.mjs';

const OUT = process.argv[2] || 'out';
const EXE = process.argv[3] || undefined;
const AXE = process.argv[4];
const BASE = 'http://127.0.0.1:4175';
fs.mkdirSync(OUT, { recursive: true });

const me = F.people[0];
const user = { ...me, id: me._id, name: me.displayName, type: 'internal', pinnedTabs: [],
  permissions: ['view_dashboard', 'view_customers', 'view_customer_profile', 'view_branch_visits', 'add_visits', 'edit_own_visits', 'delete_own_visits',
    'view_team_calendar', 'view_goals', 'view_team_goals', 'comment_on_visits', 'see_visit_locations', 'manage_customers'] };
const ALL = F.visitsFor(120, 9);
const RES = F.resourcesFrom(ALL);
const SCHED = F.schedulesFor();
const RANGE_DAYS = { '1day': 0, '7days': 7, '30days': 30, '90days': 90 };
const inRange = (date, q) => {
  const r = q.get('timeRange') || 'all';
  if (r === 'all') return true;
  if (r === 'year') return date >= '2026-01-01';
  if (r === 'custom') return (!q.get('from') || date >= q.get('from')) && (!q.get('to') || date <= q.get('to'));
  const start = new Date(`${F.TODAY}T12:00:00Z`); start.setUTCDate(start.getUTCDate() - RANGE_DAYS[r]);
  return date >= start.toISOString().slice(0, 10) && date <= F.TODAY;
};
const byReps = (rows, q, key = 'createdBy') => {
  const reps = (q.get('reps') || '').split(',').filter(Boolean);
  if (reps.length && !reps.includes('team')) return rows.filter((r) => reps.includes(r[key]));
  if (reps.includes('team')) return rows;
  return rows.filter((r) => r[key] === me._id);
};

async function setup(page, mode) {
  const log = [];
  page.on('requestfinished', async (req) => {
    const u = new URL(req.url());
    if (!u.pathname.startsWith('/api/')) return;
    const t = req.timing();
    let bytes = 0; try { bytes = (await (await req.response()).body()).length; } catch { /* ignore */ }
    log.push({ path: u.pathname, query: u.search, ms: Math.round(t.responseEnd), bytes });
  });
  await page.routeWebSocket('**/socket.io/**', (s) => s.close());
  await page.route(/maps\.google(apis)?\.com/, (r) => r.abort());
  await page.route(`${BASE}/api/**`, async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; const q = url.searchParams;
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    if (mode === 'error' && p.startsWith('/api/dashboard/')) return json({ message: 'boom' }, 500);
    if (mode === 'slow' && p.startsWith('/api/dashboard/')) await new Promise((r) => setTimeout(r, 60000));
    const empty = mode === 'empty';
    if (p === '/api/auth/verify') return json({ valid: true, authType: 'admin', role: user.role });
    if (p === '/api/auth/token') return json({ token: 'test-token' });
    if (p === '/api/user/me') return json(user);
    if (p === '/api/salesreps') return json({ data: F.people });
    if (p === '/api/my-team') return json({ team: F.people.filter((x) => x.assignedLocations.includes('Seattle')).map((x) => x._id), people: F.people });
    if (p === '/api/admin/locations') return json([{ _id: 'l1', name: 'Seattle' }, { _id: 'l2', name: 'Kent' }]);
    if (p === '/api/customers/dropdown') return json(F.customers);
    if (p === '/api/customers') return json({ customers: F.customers, pages: 1, total: F.customers.length });
    if (p === '/api/visit-types') return json(F.visitTypes);
    if (p === '/api/resource-types') return json(F.resourceTypes);
    if (p === '/api/resource-families') return json(F.resourceFamilies);
    if (p === '/api/nav-order') return json({ order: null });
    if (p.startsWith('/api/visit-cadence/week')) return json(empty ? { ...F.visitsDue(), people: [] } : F.visitsDue());
    if (p === '/api/customers/visit-comments/counts') return json({});
    if (p === '/api/visit-locations') return json({});
    if (p.startsWith('/api/sales-goals')) return json({ year: 2026, canSet: false, rows: [] });
    if (p === '/api/schedule') return json(empty ? [] : SCHED);
    const vis = empty ? [] : byReps(ALL, q);
    if (p === '/api/dashboard/visits') {
      if (q.get('filterType') === 'followup') return json(vis); // every visit in scope: the real server sends only follow-ups since phase 2
      return json(vis.filter((v) => inRange(v.date, q)));
    }
    if (p === '/api/dashboard/resources') return json((empty ? [] : byReps(RES, q, 'uploadedBy')).filter((r) => inRange(r.date, q)));
    const fus = vis.filter((v) => v.followUp);
    const counts = { all: fus.length, pending: fus.filter((v) => !v.followUpDoneOn).length, done: fus.filter((v) => v.followUpDoneOn).length, overdue: 0, today: 0, upcoming: 0, noDate: 0 };
    if (p === '/api/dashboard/stats') return json({ visits: vis.filter((v) => inRange(v.date, q)).length, resources: RES.length, keyVisits: 0, bids: 0, followUp: counts.pending, followUpCounts: counts });
    if (p === '/api/dashboard/followups/panel') return json(fus.slice(0, 6));
    if (p === '/api/dashboard/followups') return json({ rows: fus.filter((v) => inRange(v.followUpDate || v.date, q)), counts, summary: counts, doneThisWeek: 4 });
    log.push({ path: p, query: url.search, unmocked: true });
    return json([]);
  });
  return log;
}

const WIDTHS = [320, 375, 390, 768, 1024, 1440];
const TABS = ['visits', 'resources', 'followups', 'planner'];
const results = [];
const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--disable-gpu', '--no-zygote'] });
async function shot({ width, tab, mode = 'data', name, after }) {
  const phone = width < 640;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 800 : 900 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone,
    timezoneId: 'America/Los_Angeles', permissions: ['geolocation'], geolocation: { latitude: 47.6, longitude: -122.33 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-12-22T15:00:00-08:00'));
  const log = await setup(page, mode);
  const t0 = Date.now();
  await page.goto(`${BASE}/sales?tab=dashboard&dtab=${tab}`, { waitUntil: 'domcontentloaded' });
  let ready = null;
  try {
    const sel = mode === 'error' ? '.dfx-load-error' : tab === 'visits' ? '.dfx-card-value' : '.sales-dashboard-v2';
    await page.waitForSelector(sel, { timeout: 20000 });
    if (mode === 'data') await page.waitForFunction(() => !document.body.innerText.includes('Loading'), null, { timeout: 15000 }).catch(() => {});
    ready = Date.now() - t0;
  } catch { ready = 'timeout'; }
  await page.waitForTimeout(mode === 'slow' ? 1500 : 800);
  if (after) await after(page);
  const overflow = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth; const wide = [];
    for (const el of document.querySelectorAll('.sales-dashboard-v2 *')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > vw + 1 && getComputedStyle(el).position !== 'fixed') wide.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')} → ${Math.round(r.right)}px`);
    }
    const small = [];
    for (const el of document.querySelectorAll('.sales-dashboard-v2 button, .sales-dashboard-v2 a, .sales-dashboard-v2 [role=button]')) {
      const r = el.getBoundingClientRect(); if (r.width && r.height && (r.width < 24 || r.height < 24)) small.push(`${el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20) || el.className} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return { pageWidth: document.documentElement.scrollWidth, vw, wide: [...new Set(wide)].slice(0, 12), smallTargets: [...new Set(small)].slice(0, 15), smallCount: small.length };
  });
  let axe = null;
  if (AXE && mode === 'data' && (width === 390 || width === 1440)) {
    await page.addScriptTag({ path: AXE });
    axe = await page.evaluate(async () => {
      const r = await window.axe.run(document.querySelector('.sales-dashboard-v2') || document, { resultTypes: ['violations'] });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, sample: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
    });
  }
  const file = `${name || `${tab}-${mode}`}-${width}.png`;
  await page.screenshot({ path: path.join(OUT, file), fullPage: true });
  const api = log.filter((l) => !l.unmocked);
  results.push({ file, width, tab, mode, readyMs: ready, apiCalls: api.length, apiBytes: api.reduce((s, l) => s + (l.bytes || 0), 0),
    dashboardCalls: api.filter((l) => l.path.startsWith('/api/dashboard') || l.path === '/api/schedule').map((l) => `${l.path}${l.query} ${l.bytes}B`),
    unmocked: [...new Set(log.filter((l) => l.unmocked).map((l) => l.path))], overflow, axe });
  await ctx.close();
}
for (const width of WIDTHS) for (const tab of TABS) await shot({ width, tab });
for (const width of [390, 1440]) {
  await shot({ width, tab: 'visits', mode: 'empty' });
  await shot({ width, tab: 'followups', mode: 'empty' });
  await shot({ width, tab: 'visits', mode: 'error' });
  await shot({ width, tab: 'visits', mode: 'slow', name: 'visits-loading' });
  await shot({ width, tab: 'visits', name: 'visits-open-row', after: async (p) => { await p.locator('.dfx-row, [class*=dfx-item] button').first().click().catch(() => {}); await p.waitForTimeout(500); } });
  await shot({ width, tab: 'visits', name: 'visits-filters', after: async (p) => { await p.getByRole('button', { name: /^Filters/ }).first().click().catch(() => {}); await p.waitForTimeout(500); } });
  await shot({ width, tab: 'visits', name: 'visits-add-menu', after: async (p) => { await p.locator('.dab-fab, [aria-label*="Add"]').last().click().catch(() => {}); await p.waitForTimeout(500); } });
}
await shot({ width: 1440, tab: 'visits', name: 'visits-byrep', after: async (p) => {
  await p.getByRole('button', { name: /^Filters/ }).first().click(); await p.getByRole('radio', { name: 'By rep', exact: true }).click().catch(() => {});
  await p.getByRole('button', { name: 'Close filters', exact: true }).click().catch(() => {}); await p.waitForTimeout(600); } });
await shot({ width: 390, tab: 'visits', name: 'visits-range-sheet', after: async (p) => { await p.locator('.dfx-range-phone').click().catch(() => {}); await p.waitForTimeout(400); } });
await shot({ width: 390, tab: 'visits', name: 'visits-finder', after: async (p) => { await p.getByRole('button', { name: /Find a customer/i }).first().click().catch(() => {}); await p.waitForTimeout(500); } });
await shot({ width: 1440, tab: 'visits', name: 'visits-finder', after: async (p) => { await p.getByRole('button', { name: /Find a customer/i }).first().click().catch(() => {}); await p.waitForTimeout(500); } });
await shot({ width: 1440, tab: 'visits', name: 'visits-search-page3', after: async (p) => {
  const next = p.getByRole('button', { name: /next|page 3|^3$/i }); await next.first().click().catch(() => {}); await p.waitForTimeout(300);
  await p.getByRole('searchbox').first().fill('Pinecrest').catch(async () => { await p.locator('input[type=search], .dsearch input, input[placeholder*="Search"]').first().fill('Pinecrest'); });
  await p.waitForTimeout(600); } });
// Keyboard: the first 25 Tab stops on the Visits tab, with whether a focus ring is drawn.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Los_Angeles', permissions: ['geolocation'], geolocation: { latitude: 47.6, longitude: -122.33 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); await page.clock.setFixedTime(new Date('2026-12-22T15:00:00-08:00'));
  await setup(page, 'data'); await page.goto(`${BASE}/sales?tab=dashboard&dtab=visits`); await page.waitForSelector('.dfx-card-value'); await page.waitForTimeout(1000);
  const stops = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => { const el = document.activeElement; if (!el) return null; const cs = getComputedStyle(el);
      return { label: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40),
        ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== 'none' }; }));
  }
  results.push({ file: 'keyboard-1440', keyboard: stops }); await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(`done: ${results.length} captures`);
