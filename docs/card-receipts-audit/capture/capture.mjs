// CC Receipts audit capture: drives the real page (a production build under `vite preview`) with a mocked API and synthetic
// data, at six widths: screenshots, horizontal-overflow check, axe, small tap targets, console errors, API calls and payloads.
// Usage: node capture.mjs <outDir> [baseUrl=http://127.0.0.1:4181] [axe.min.js]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import * as F from './fixture.mjs';

const OUT = path.resolve(process.argv[2] || 'out');
const BASE = process.argv[3] || 'http://127.0.0.1:4181';
const AXE = process.argv[4] ? fs.readFileSync(process.argv[4], 'utf8') : '';
const WIDTHS = (process.env.WIDTHS || '320,375,390,768,1024,1440').split(',').map(Number);
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
fs.mkdirSync(OUT, { recursive: true });

const PERMS = {
  accounting: ['view_dashboard', 'view_customers', 'use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'approve_receipts_accounting', 'export_card_receipts', 'export_all_card_receipts',
    'manage_company_cards', 'view_company_cards', 'check_amex_statements', 'edit_any_card_receipt', 'void_any_card_receipt', 'delete_card_receipts', 'mark_no_receipt', 'add_receipts_for_others',
    'add_several_card_receipts', 'send_receipt_reminders', 'add_receipt_categories', 'edit_receipt_categories', 'reorder_receipt_categories', 'delete_receipt_categories'],
  holder: ['use_card_receipts']
};
const me = (persona) => ({ id: F.people[persona === 'accounting' ? 0 : 1].id, _id: F.people[persona === 'accounting' ? 0 : 1].id, username: persona, displayName: F.people[persona === 'accounting' ? 0 : 1].name,
  name: F.people[persona === 'accounting' ? 0 : 1].name, type: 'internal', role: persona === 'accounting' ? 'accounting' : 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], pinnedTabs: [], permissions: PERMS[persona] });
const ALL = F.expenses(60, { everyone: true });
const MINE = F.expenses(24, { everyone: false });
const jpg = () => fs.readFileSync(path.join(OUT, 'synthetic-receipt.jpg'));

/** modes: ok | empty | error | slow | uploadfail | savefail */
async function setup(page, persona, mode, log) {
  page.on('requestfinished', async (req) => {
    const u = new URL(req.url()); if (!u.pathname.startsWith('/api/')) return;
    let bytes = 0; try { bytes = (await (await req.response()).body()).length; } catch { /* ignore */ }
    log.push({ path: u.pathname, query: u.search, method: req.method(), start: Math.round(req.timing().startTime), ms: Math.round(req.timing().responseEnd), bytes });
  });
  await page.routeWebSocket('**/socket.io/**', (s) => s.close());
  await page.route(/maps\.google(apis)?\.com/, (r) => r.abort());
  await page.route(`${BASE}/api/**`, async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; const q = url.searchParams; const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    if (p === '/api/auth/verify') return json({ valid: true, authType: 'admin', role: me(persona).role });
    if (p === '/api/auth/token') return json({ token: 't' });
    if (p === '/api/user/me') return json(me(persona));
    if (p === '/api/nav-order') return json({ order: null });
    if (p === '/api/admin/locations') return json([{ _id: 'l1', name: 'Seattle' }, { _id: 'l2', name: 'Kent' }]);
    if (p === '/api/card-receipts/me') return json({ user: { id: me(persona).id, name: me(persona).name, location: 'Seattle' }, card: F.cards[persona === 'accounting' ? 0 : 1], cards: [F.cards[persona === 'accounting' ? 0 : 1]], categories: F.categories, role: me(persona).role, today: F.TODAY });
    if (p === '/api/card-receipts/categories') return json({ categories: F.categories });
    if (p === '/api/card-receipts/usual-categories') return json({ usual: [] });
    if (p === '/api/card-receipts/scan/warm') return route.fulfill({ status: 204 });
    if (p === '/api/card-receipts/cards') return json({ cards: F.cards, people: F.people.map((x) => ({ id: x.id, name: x.name, role: 'sales_rep', location: x.location, active: true })) });
    if (p === '/api/card-receipts/cardholders') return json({ holders: F.people.map((x) => ({ id: x.id, name: x.name, active: true })) });
    if (p === '/api/card-receipts/add-for-holders') return json({ holders: F.people.map((x) => ({ id: x.id, name: x.name, cards: F.cards.filter((c) => c.userId === x.id) })) });
    if (p === '/api/card-receipts/no-receipt-reasons') return json({ reasons: [] });
    if (p === '/api/card-receipts/auto-reminders') return json({ on: false });
    if (p === '/api/card-receipts/attachments') { if (mode === 'uploadfail') return json({ message: 'Could not store the receipt. Try again.' }, 502); await new Promise((r) => setTimeout(r, 900)); return json({ url: '/api/card-receipts/files/img_1797990000000_0123456789abcdef01234567.jpg', duplicate: null }); }
    if (p === '/api/card-receipts/scan') return json({ scan: { isReceipt: true, onePayment: true, date: F.TODAY, merchant: 'Sample Fuel & Mart', totalCents: 9069, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', subcategory: '', note: '' } });
    if (p.startsWith('/api/card-receipts/files/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'private, max-age=3600' }, body: F.receiptSvg() });
    if (p === '/api/card-receipts/expenses' && method === 'POST') { if (mode === 'savefail') return json({ message: 'Could not save the receipt.' }, 500); return json({ expense: MINE[0] }); }
    if (p === '/api/card-receipts/expenses') {
      if (mode === 'error') return json({ message: 'Could not load the expenses.' }, 500);
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 20000));
      if (mode === 'empty') return json({ expenses: [] });
      const scope = q.get('scope');
      const src = persona === 'accounting' ? ALL : MINE;
      if (scope === 'waiting') return json({ expenses: src.filter((e) => e.status === 'waiting') });
      if (scope === 'todo') return json({ expenses: MINE.filter((e) => ['missing', 'sent_back'].includes(e.status)) });
      return json({ expenses: src });
    }
    if (p === '/api/card-receipts/statements') return json(mode === 'empty' ? { ...F.statements(), lines: [], imports: [] } : F.statements());
    if (p === '/api/card-receipts/statements/months') return json({ issuer: '', months: [{ month: '2026-12', lines: 1065, from: '2026-11-28', to: '2026-12-27', banks: [{ issuer: 'amex', lines: 1065, from: '2026-11-28', to: '2026-12-27' }] }], notOnStatement: 3 });
    if (p === '/api/card-receipts/statements/tie-out') return json({ month: '2026-12', issuer: 'amex', period: null, nonPayment: 1038, answered: 1020, leftOut: [], payments: { count: 3, cents: -1 } });
    if (p.startsWith('/api/customers')) return json({ partners: [], customers: [], totalCount: 0 });
    if (p.startsWith('/api/presence')) return json({ success: true });
    log.push({ path: p, unmocked: true, bytes: 0 }); return json({});
  });
}

async function checks(page, w, name, extra = {}) {
  const r = await page.evaluate(() => {
    const vis = (el) => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const scroller = document.scrollingElement; const overflowDoc = scroller.scrollWidth - scroller.clientWidth;
    const clipped = [...document.querySelectorAll('.ccr *')].filter((el) => vis(el) && el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('[class*="tabs"], .ccr-scroll-x')).slice(0, 3).map((el) => el.className?.toString().slice(0, 60) || el.tagName);
    const small = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input:not([type=hidden]), select')].filter(vis)
      .map((el) => { const b = el.getBoundingClientRect(); return { cls: (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).toString().trim().slice(0, 40), w: Math.round(b.width), h: Math.round(b.height) }; })
      .filter((x) => x.w < 44 || x.h < 44);
    return { overflowDoc, clipped, smallTargets: small.length, smallSamples: small.slice(0, 6), interactive: document.querySelectorAll('button, a[href], input, select').length };
  });
  let axe = null;
  if (AXE && (w === 390 || w === 1440)) {
    await page.evaluate(AXE);
    axe = await page.evaluate(async () => { const res = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }); return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(' ').slice(0, 90) })); });
  }
  return { scene: name, width: w, ...r, axe, ...extra };
}

const results = [];
const browser = await chromium.launch();
// The synthetic receipt photo the upload scenes pick (made-up store).
{ const pg = await browser.newPage({ viewport: { width: 600, height: 1000 } }); await pg.setContent(`<body style="margin:0">${F.receiptSvg()}</body>`); await pg.screenshot({ path: path.join(OUT, 'synthetic-receipt.jpg'), type: 'jpeg', quality: 85 }); await pg.close(); }

async function run(persona, mode, name, fn, widths = WIDTHS) {
  if (ONLY && !ONLY.includes(name) && !ONLY.includes(`${persona}/${name}`)) return;
  for (const w of widths) {
    const phone = w < 640;
    const ctx = await browser.newContext({ viewport: { width: w, height: phone ? 800 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 47.6, longitude: -122.3 } });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000); const log = []; const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 160)));
    await setup(page, persona, mode, log);
    try {
      await fn(page, w, phone);
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(OUT, `${persona}-${name}-${w}.png`) });
      const c = await checks(page, w, `${persona}/${name}`, { errors, calls: log.filter((l) => !l.unmocked).length, unmocked: [...new Set(log.filter((l) => l.unmocked).map((l) => l.path))], apiBytes: log.reduce((a, l) => a + l.bytes, 0), requests: log.filter((l) => !l.unmocked) });
      results.push(c);
      console.log(`${persona}/${name} @${w}: overflow ${c.overflowDoc}, small targets ${c.smallTargets}/${c.interactive}, axe ${c.axe ? c.axe.length : '-'}, errors ${errors.length}`);
    } catch (e) { results.push({ scene: `${persona}/${name}`, width: w, failed: String(e.message).split('\n')[0] }); console.log(`${persona}/${name} @${w}: FAILED ${String(e.message).split('\n')[0]}`); try { await page.screenshot({ path: path.join(OUT, `${persona}-${name}-${w}-FAILED.png`) }); } catch { /* */ } }
    await ctx.close();
  }
}
const open = async (page, q = '') => { await page.goto(`${BASE}/sales?tab=card_receipts${q}`); await page.waitForSelector('.ccr', { timeout: 15000 }); await page.waitForTimeout(600); };
const openRow = async (p) => { const t = p.locator('tbody tr button[aria-label^="Open "]').first(); if (await t.count()) await t.click(); else await p.locator('.ccr-pbox [role="button"]').first().click(); await p.waitForTimeout(600); };
const filters = (page) => page.getByRole('button', { name: /^Filters/ }).first().click();

await run('accounting', 'ok', 'expenses', (p) => open(p));
await run('accounting', 'ok', 'filters', async (p) => { await open(p); await filters(p); });
await run('accounting', 'ok', 'drawer', async (p) => { await open(p); await openRow(p); });
await run('accounting', 'ok', 'viewer', async (p) => { await open(p); await openRow(p); await p.locator('button.ccr-receipt-img').first().click(); await p.waitForTimeout(700); });
await run('accounting', 'ok', 'waiting', async (p) => { await open(p); await p.getByRole('tab', { name: /Waiting/ }).click(); });
await run('accounting', 'ok', 'statements', async (p) => { await open(p); await p.getByRole('tab', { name: /Statements/ }).click(); await p.waitForTimeout(500); });
await run('accounting', 'ok', 'cards', async (p) => { await open(p); await p.getByRole('tab', { name: /Cards/ }).click(); await p.waitForTimeout(500); });
await run('accounting', 'ok', 'add-choice', async (p) => { await open(p); await p.getByRole('button', { name: 'Add receipt' }).click(); });
await run('accounting', 'ok', 'more-menu', async (p) => { await open(p); await p.getByRole('button', { name: /^More|⋯|Actions/ }).first().click().catch(() => {}); });
await run('accounting', 'error', 'list-error', (p) => open(p));
await run('accounting', 'empty', 'list-empty', (p) => open(p));
await run('accounting', 'slow', 'list-loading', async (p) => { await p.goto(`${BASE}/sales?tab=card_receipts`); await p.waitForTimeout(1500); });
await run('holder', 'ok', 'expenses', (p) => open(p));
await run('holder', 'ok', 'scrolled-bottom', async (p) => { await open(p); await p.evaluate(() => { const b = document.querySelector('.ccr'); if (b) b.scrollTop = b.scrollHeight; document.querySelectorAll('*').forEach((el) => { if (el.scrollHeight > el.clientHeight + 200 && getComputedStyle(el).overflowY !== 'visible') el.scrollTop = el.scrollHeight; }); }); await p.waitForTimeout(500); }, [320, 390, 768]);
await run('holder', 'ok', 'add-choice', async (p) => { await open(p); await p.getByRole('button', { name: 'Add receipt' }).click(); });
const pickPhoto = async (p) => { await open(p); await p.getByRole('button', { name: 'Add receipt' }).click(); await p.waitForTimeout(400); await p.locator('input[type="file"]').first().setInputFiles(path.join(OUT, 'synthetic-receipt.jpg')); await p.waitForTimeout(2500); };
await run('holder', 'ok', 'add-form', pickPhoto);
await run('holder', 'uploadfail', 'add-form-upload-failed', pickPhoto);
await run('holder', 'savefail', 'add-form-save-failed', async (p) => { await pickPhoto(p); await p.getByRole('button', { name: /Send for approval/ }).click().catch(() => {}); await p.waitForTimeout(800); });

const rf = path.join(OUT, 'capture-results.json'); let prev = []; try { prev = JSON.parse(fs.readFileSync(rf, 'utf8')); } catch { /* first run */ }
const keep = prev.filter((x) => !results.some((r) => r.scene === x.scene && r.width === x.width));
fs.writeFileSync(rf, JSON.stringify([...keep, ...results], null, 1));
await browser.close();
