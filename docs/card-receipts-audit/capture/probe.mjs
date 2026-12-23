// Behaviour probes for the CC Receipts audit (synthetic data, mocked API): hung upload, offline save, double-click Send, retry after
// a failed upload, keyboard focus visibility, Esc handling, tab-switch refetches. Usage: node probe.mjs <outDir> [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import * as F from './fixture.mjs';

const OUT = path.resolve(process.argv[2] || 'out'); const BASE = process.argv[3] || 'http://127.0.0.1:4181';
fs.mkdirSync(OUT, { recursive: true });
const PHOTO = path.join(OUT, 'synthetic-receipt.jpg');
const user = { id: F.people[1].id, _id: F.people[1].id, username: 'priya', displayName: 'Priya Raman', name: 'Priya Raman', type: 'internal', role: 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], pinnedTabs: [], permissions: ['use_card_receipts'] };
const MINE = F.expenses(24, { everyone: false });
const out = {};
const browser = await chromium.launch();

async function ctxFor(w = 390, tweak = {}) {
  const phone = w < 640;
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const seen = [];
  await page.routeWebSocket('**/socket.io/**', (s) => s.close());
  await page.route(/maps\.google/, (r) => r.abort());
  await page.route(`${BASE}/api/**`, async (route) => {
    const u = new URL(route.request().url()); const p = u.pathname; const m = route.request().method(); const j = (b, s = 200) => route.fulfill({ status: s, json: b });
    if (p.startsWith('/api/card-receipts')) seen.push(`${m} ${p}${u.search}`);
    if (p === '/api/auth/verify') return j({ valid: true, authType: 'admin', role: 'sales_rep' });
    if (p === '/api/auth/token') return j({ token: 't' }); if (p === '/api/user/me') return j(user); if (p === '/api/nav-order') return j({ order: null });
    if (p === '/api/admin/locations') return j([{ _id: 'l1', name: 'Seattle' }]);
    if (p === '/api/card-receipts/me') return j({ user: { id: user.id, name: user.name, location: 'Seattle' }, card: F.cards[1], cards: [F.cards[1]], categories: F.categories, role: 'sales_rep', today: F.TODAY });
    if (p === '/api/card-receipts/categories') return j({ categories: F.categories });
    if (p === '/api/card-receipts/usual-categories') return j({ usual: [] });
    if (p === '/api/card-receipts/scan/warm') return route.fulfill({ status: 204 });
    if (p === '/api/card-receipts/scan') return j({ scan: { isReceipt: true, onePayment: true, date: F.TODAY, merchant: 'Sample Fuel & Mart', totalCents: 9069, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', subcategory: '', note: '' } });
    if (p.startsWith('/api/card-receipts/files/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: F.receiptSvg() });
    if (tweak.handler) { const r = await tweak.handler(route, p, m, j); if (r === true) return; }
    if (p === '/api/card-receipts/attachments') return j({ url: '/api/card-receipts/files/img_1797990000000_0123456789abcdef01234567.jpg', duplicate: null });
    if (p === '/api/card-receipts/expenses' && m === 'POST') return j({ expense: MINE[0] });
    if (p === '/api/card-receipts/expenses') { const sc = u.searchParams.get('scope'); return j({ expenses: sc === 'waiting' ? [] : sc === 'todo' ? MINE.filter((e) => e.status === 'missing') : MINE }); }
    return j({});
  });
  return { ctx, page, seen };
}
const open = async (page) => { await page.goto(`${BASE}/sales?tab=card_receipts`); await page.waitForSelector('.ccr', { timeout: 20000 }); await page.waitForTimeout(500); };
const toForm = async (page) => { await page.getByRole('button', { name: 'Add receipt' }).click(); await page.waitForTimeout(300); await page.locator('input[type="file"]').first().setInputFiles(PHOTO); };

// 1. A hung upload: does the form ever give the person a way out other than closing it?
{ const { ctx, page } = await ctxFor(390, { handler: async (route, p) => { if (p === '/api/card-receipts/attachments') { await new Promise(() => {}); } } });
  await open(page); await toForm(page); await page.waitForTimeout(30000);
  const save = page.getByRole('button', { name: /Send for approval/ });
  out.hungUpload = { after30s: { saveDisabled: await save.isDisabled().catch(() => null), text: (await page.locator('.fm-modal, [role=dialog]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300) } };
  await page.screenshot({ path: path.join(OUT, 'probe-hung-upload-390.png') }); await ctx.close(); }

// 2. Double-click Send for approval: how many POSTs?
{ const { ctx, page, seen } = await ctxFor(1440, { handler: async (route, p, m) => { if (p === '/api/card-receipts/expenses' && m === 'POST') { await new Promise((r) => setTimeout(r, 1500)); } } });
  await open(page); await toForm(page); await page.waitForTimeout(2500);
  await page.getByLabel(/Category/i).first().click().catch(() => {}); await page.waitForTimeout(200);
  const btn = page.getByRole('button', { name: /Send for approval/ });
  await page.keyboard.press('Escape').catch(() => {});
  await btn.dblclick({ delay: 20 }).catch(() => {}); await page.waitForTimeout(2500);
  out.doubleClick = { postCount: seen.filter((s) => s === 'POST /api/card-receipts/expenses').length, note: 'form may have stopped on a missing field first; see formState', formState: (await page.locator('.ccr-form-error, .fm-banner').first().innerText().catch(() => 'none')).slice(0, 200) };
  await ctx.close(); }

// 3. Offline when saving: is what was typed kept, and what does the person read?
{ const { ctx, page } = await ctxFor(390);
  await open(page); await toForm(page); await page.waitForTimeout(2500);
  await ctx.setOffline(true);
  await page.getByRole('button', { name: /Send for approval/ }).click().catch(() => {}); await page.waitForTimeout(1200);
  const form = await page.locator('[role=dialog], .fm-modal').first().innerText().catch(() => '');
  out.offlineSave = { stillOpen: form.length > 0, text: form.replace(/\s+/g, ' ').slice(0, 400) };
  await page.screenshot({ path: path.join(OUT, 'probe-offline-save-390.png') }); await ctx.close(); }

// 4. A failed upload: is the photo still there to retry, or must it be picked again?
{ const { ctx, page } = await ctxFor(390, { handler: async (route, p, m, j) => { if (p === '/api/card-receipts/attachments') { j({ message: 'Could not store the receipt. Try again.' }, 502); return true; } } });
  await open(page); await toForm(page); await page.waitForTimeout(2000);
  const t = (await page.locator('[role=dialog], .fm-modal').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  out.failedUpload = { shows: t.slice(0, 300), hasRetryButton: /retry/i.test(t), hasTakePhotoAgain: /replace|take|upload/i.test(t) };
  await ctx.close(); }

// 5. Keyboard: Tab from the top, how many of the first 30 stops show a focus ring? Esc closes the opened receipt?
{ const { ctx, page } = await ctxFor(1440);
  await open(page); await page.mouse.click(5, 5);
  const stops = [];
  for (let i = 0; i < 30; i++) { await page.keyboard.press('Tab'); stops.push(await page.evaluate(() => { const el = document.activeElement; if (!el || el === document.body) return { name: 'body', ring: false }; const s = getComputedStyle(el); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; return { name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 28), ring }; })); }
  out.keyboard = { stops: stops.length, withoutVisibleRing: stops.filter((s) => !s.ring).length, samples: stops.filter((s) => !s.ring).slice(0, 8).map((s) => s.name) };
  await page.locator('.ccr-row, tbody tr').first().click().catch(() => {}); await page.waitForTimeout(500);
  const before = await page.locator('[role=dialog]').count(); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  out.escape = { dialogsBefore: before, dialogsAfter: await page.locator('[role=dialog]').count() };
  await ctx.close(); }

// 6. Tab switches and the 30 s refetch: what is fetched when going Expenses → Waiting → Expenses → Waiting?
{ const { ctx, page, seen } = await ctxFor(1440);
  await open(page); const base = seen.length;
  await page.getByRole('tab', { name: /Waiting/ }).click().catch(() => {}); await page.waitForTimeout(500);
  await page.getByRole('tab', { name: /Expenses|My expenses/ }).click().catch(() => {}); await page.waitForTimeout(500);
  out.tabSwitch = { onOpen: seen.slice(0, base).filter((s) => !s.includes('/files/')), afterTwoSwitches: seen.slice(base).filter((s) => !s.includes('/files/')) };
  await ctx.close(); }

fs.writeFileSync(path.join(OUT, 'probe-results.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
await browser.close();
