// @vitest-environment jsdom
// Email Log render: the tiles and rows, a tile narrowing the list (the read carries the feature), the Gmail-backup and failed
// results with their reason, a cc, an empty day, a failed read, and the phone cards. The API is a fake keyed on the URL.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const ROWS = [
  { id: 'e1', sentAt: new Date(2026, 11, 21, 8, 42).toISOString(), recipients: [{ address: 'rep.one@example.com', role: 'to' }, { address: 'rep.two@example.com', role: 'to' }, { address: 'rep.three@example.com', role: 'to' }], subject: '147 customers to visit this week', kind: 'visit_reminder', result: 'sent', error: '', runtime: 'render' },
  { id: 'e2', sentAt: new Date(2026, 11, 21, 8, 15).toISOString(), recipients: [{ address: 'manager@example.com', role: 'to' }], subject: 'Pending receipts', kind: 'receipt_reminder', result: 'sent_backup', error: '', runtime: 'lambda:jobs' },
  { id: 'e3', sentAt: new Date(2026, 11, 21, 7, 3).toISOString(), recipients: [{ address: 'boss@example.com', role: 'cc' }], subject: 'Selection Sheet: Ann', kind: 'selection_sheet', result: 'failed', error: 'SES error: refused', runtime: 'lambda:ops' }
];
const SUMMARY = { total: 3, failed: 1, byKind: { visit_reminder: 1, receipt_reminder: 1, selection_sheet: 1 } };
const fake = { queries: [] as URLSearchParams[], empty: false, fail: false };
const answer = (url: string) => {
  const params = new URL(String(url), 'http://localhost').searchParams;
  fake.queries.push(params);
  if (fake.fail) return Promise.resolve(new Response(JSON.stringify({ message: 'Couldn’t load the email log.' }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
  const kind = params.get('kind');
  const rows = fake.empty ? [] : ROWS.filter((r) => (!kind || r.kind === kind) && (!params.get('result') || r.result === params.get('result')));
  const body = { total: rows.length, page: 1, limit: 50, summary: fake.empty ? { total: 0, failed: 0, byKind: {} } : SUMMARY, rows };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string) => answer(u), resetSessionExpiredGuard() {} }));

const { default: EmailLogPage } = await import('./EmailLogPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';
const show = async () => { render(<EmailLogPage currentUser={{ permissions: ['view_email_log'] }} />); await settle(); };
const phone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('max-width: 639px'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as never;
};

beforeEach(() => { fake.queries = []; fake.empty = false; fake.fail = false; phone(false); Element.prototype.scrollIntoView = () => {}; });
afterEach(cleanup);

describe('Email Log', () => {
  it('shows the day, a tile per feature with its count, and every row', async () => {
    await show();
    expect(text()).toContain('Email Log');
    expect(text()).toContain('Today · 3 emails');
    for (const label of ['All emails', 'Visit reminder', 'Receipt reminder', 'Selection sheet', 'Failed']) expect(screen.getByRole('button', { name: new RegExp(`^\\d+${label}$`) })).toBeTruthy();
    expect(text()).toContain('rep.one@example.com');
    expect(text()).toContain('147 customers to visit this week');
    expect(text()).toContain('Render');
    expect(text()).toContain('AWS · jobs');
    expect(text()).toContain('8:42 AM');
  });

  it('shows an email to several people once, with the first two addresses and "+1 more"', async () => {
    await show();
    expect(text()).toContain('rep.one@example.com');
    expect(text()).toContain('rep.two@example.com');
    expect(text()).not.toContain('rep.three@example.com');
    expect(text()).toContain('+1 more');
    expect(document.querySelector('[title*="rep.three@example.com"]')).toBeTruthy(); // all three in the tooltip
    expect(document.querySelectorAll('tbody tr')).toHaveLength(3); // three emails, not five recipients
  });

  it('asks for today only (the viewer\'s own day) and the first page of 50', async () => {
    await show();
    const q = fake.queries[0]!;
    expect(new Date(q.get('to')!).getTime() - new Date(q.get('from')!).getTime()).toBeGreaterThanOrEqual(23 * 3600 * 1000);
    expect(q.get('page')).toBe('1'); expect(q.get('limit')).toBe('50');
    expect(q.get('kind')).toBeNull();
  });

  it('says how each one went: the Gmail backup in its own colour, a failure with its reason, a cc marked', async () => {
    await show();
    expect(text()).toContain('Sent by Gmail backup');
    expect(text()).toContain('Failed');
    expect(text()).toContain('SES error: refused');
    expect(text()).toContain('cc');
    expect(document.querySelector('.el-chip.is-warn')?.textContent).toBe('Sent by Gmail backup');
    expect(document.querySelector('.el-chip.is-bad')?.textContent).toBe('Failed');
  });

  it('narrows to a feature when its tile is tapped, and back when tapped again', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^1Visit reminder$/ }));
    await settle();
    expect(fake.queries.at(-1)!.get('kind')).toBe('visit_reminder');
    expect(text()).toContain('147 customers to visit this week');
    expect(text()).not.toContain('Pending receipts');
    expect(screen.getByRole('button', { name: /^1Visit reminder$/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^1Visit reminder$/ }));
    await settle();
    expect(fake.queries.at(-1)!.get('kind')).toBeNull();
    expect(text()).toContain('Pending receipts');
  });

  it('lists only the failed ones from the Failed tile', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^1Failed$/ }));
    await settle();
    expect(fake.queries.at(-1)!.get('result')).toBe('failed');
    expect(text()).toContain('Selection Sheet: Ann');
    expect(text()).not.toContain('Pending receipts');
  });

  it('says so when nothing was sent today', async () => {
    fake.empty = true;
    await show();
    expect(text()).toContain('No emails have been logged yet.');
    expect(document.querySelector('.el-pager, .pagination')).toBeNull();
  });

  it('shows a failed read in words and keeps the screen', async () => {
    fake.fail = true;
    await show();
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t load the email log.');
    expect(text()).toContain('Email Log');
  });

  it('is a card per email on a phone', async () => {
    phone(true);
    await show();
    expect(document.querySelectorAll('.el-card')).toHaveLength(3);
    expect(document.querySelector('table')).toBeNull();
    expect(text()).toContain('rep.one@example.com');
  });

  it('narrows by feature and result from the Filters panel, and Clear puts it back', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    fireEvent.change(document.getElementById('el-filter-kind')!, { target: { value: 'selection_sheet' } });
    await settle();
    expect(fake.queries.at(-1)!.get('kind')).toBe('selection_sheet');
    fireEvent.change(document.getElementById('el-filter-result')!, { target: { value: 'failed' } });
    await settle();
    expect(fake.queries.at(-1)!.get('result')).toBe('failed');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await settle();
    expect(fake.queries.at(-1)!.get('kind')).toBeNull();
    expect(fake.queries.at(-1)!.get('result')).toBeNull();
  });

  it('shows every day when asked, with the date on each time', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    await settle();
    const q = fake.queries.at(-1)!;
    expect(q.get('from')).toBeNull(); expect(q.get('to')).toBeNull();
    expect(text()).toContain('All days · 3 emails');
    expect(text()).toContain('Dec 21, 8:42 AM');
  });

  it('searches after a pause in typing, asking for page 1', async () => {
    await show();
    const box = document.querySelector('input[type="search"], .dash-search input, input[aria-label="Search emails"]') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'ann' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    await settle();
    expect(fake.queries.at(-1)!.get('q')).toBe('ann');
    expect(fake.queries.at(-1)!.get('page')).toBe('1');
  });

  it('refreshes from the button', async () => {
    await show();
    const before = fake.queries.length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await settle();
    expect(fake.queries.length).toBeGreaterThan(before);
  });
});
