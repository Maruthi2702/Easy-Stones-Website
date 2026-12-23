// What the browser downloads (JS / CSS / fonts / images) to open CC Receipts cold, on the production build; sizes raw and gzipped.
import { chromium } from 'playwright';
import zlib from 'node:zlib';
import * as F from './fixture.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:4181';
const user = { id: F.people[1].id, _id: F.people[1].id, username: 'priya', displayName: 'Priya Raman', name: 'Priya Raman', type: 'internal', role: 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], pinnedTabs: [], permissions: ['use_card_receipts'] };
const MINE = F.expenses(24, { everyone: false });
const browser = await chromium.launch();
for (const w of [390, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, serviceWorkers: 'block' }); const page = await ctx.newPage();
  const files = [];
  page.on('response', async (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) return; try { const b = await r.body(); files.push({ path: u.pathname, type: r.headers()['content-type']?.split(';')[0], raw: b.length, gz: zlib.gzipSync(b).length }); } catch { /* */ } });
  await page.routeWebSocket('**/socket.io/**', (s) => s.close()); await page.route(/maps\.google/, (r) => r.abort());
  await page.route(`${BASE}/api/**`, (route) => { const u = new URL(route.request().url()); const p = u.pathname; const j = (b) => route.fulfill({ json: b });
    if (p === '/api/auth/verify') return j({ valid: true, authType: 'admin', role: 'sales_rep' }); if (p === '/api/auth/token') return j({ token: 't' }); if (p === '/api/user/me') return j(user); if (p === '/api/nav-order') return j({ order: null });
    if (p === '/api/card-receipts/me') return j({ user: { id: user.id, name: user.name, location: 'Seattle' }, card: F.cards[1], cards: [F.cards[1]], categories: F.categories, role: 'sales_rep', today: F.TODAY });
    if (p.startsWith('/api/card-receipts/files/')) return route.fulfill({ contentType: 'image/svg+xml', body: F.receiptSvg() });
    if (p === '/api/card-receipts/expenses') return j({ expenses: u.searchParams.get('scope') === 'mine' ? MINE : [] }); return j({}); });
  const t0 = Date.now(); await page.goto(`${BASE}/sales?tab=card_receipts`); await page.waitForSelector('.ccr'); await page.waitForLoadState('networkidle');
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const lcp = performance.getEntriesByType('largest-contentful-paint').at(-1); return { domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), lcp: lcp ? Math.round(lcp.startTime) : null }; });
  const by = (t) => files.filter((f) => (f.type || '').includes(t));
  const sum = (a, k) => a.reduce((s, f) => s + f[k], 0);
  console.log(`\n== ${w}px, cold cache, local server (no network throttling) ==`);
  console.log(`nav timings ms:`, JSON.stringify(nav), `wall to .ccr: ${Date.now() - t0} ms`);
  for (const t of ['javascript', 'css', 'font', 'image']) console.log(`${t.padEnd(11)} ${String(by(t).length).padStart(3)} files  raw ${(sum(by(t), 'raw') / 1024).toFixed(0).padStart(6)} KB  gzip ${(sum(by(t), 'gz') / 1024).toFixed(0).padStart(6)} KB`);
  console.log('largest JS:', by('javascript').sort((a, b) => b.raw - a.raw).slice(0, 6).map((f) => `${f.path.split('/').pop()} ${(f.raw / 1024).toFixed(0)}KB/${(f.gz / 1024).toFixed(0)}KB gz`).join(' | '));
  await ctx.close();
}
await browser.close();
