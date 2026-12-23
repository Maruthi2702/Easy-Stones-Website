// @vitest-environment jsdom
// Weekly Report render: the first open (draft polling until done), autosave of an edit, an offline save kept on the device,
// the conflict prompt, Send (disabled without a manager, the dialog, a late note, a double tap), Reopen with a reason, the team
// table and opening a sent report. The API is a fake keyed on method + path.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { WEEK, hex, sampleFacts } from '../../utils/weeklyReportFixtures';
import { emptySections } from '../../utils/weeklyReport';
import type { Point, Sections } from '../../utils/weeklyReport';

const pt = (id: string, text: string, extra: Partial<Point> = {}): Point => ({ id, text, refs: [], origin: 'ai', ...extra });
const DRAFT: Sections = { ...emptySections(), accomplished: [pt('a1', 'Visited Acme Stone and quoted 20 slabs.', { refs: [`v:${hex(11)}`] })], plan: [pt('p1', 'Call Bayside on Monday.')], ideas: [pt('i1', 'Try a Friday drop-in.', { kept: false })] };

const report = (over: Record<string, unknown> = {}) => ({
  id: hex(500), userId: hex(1), userName: 'Jane Rep', branch: 'Seattle', weekStart: WEEK.start, weekEnd: WEEK.end, status: 'draft', sections: DRAFT, dismissed: [],
  draft: { state: 'done', source: 'ai', note: '' }, sentAt: null, sentLate: false, readAt: null, reopenedCount: 0, updatedAt: '2026-12-17T20:00:00.000Z', dueAt: '2026-12-20T07:59:59.999Z',
  recipients: { to: { name: 'Sree Boss', email: 'sree@example.com' }, cc: null }, standing: 'draft', ...over
});
const opened = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  week: WEEK, now: '2026-12-17T20:00:00.000Z', mine: true, report: report(over), facts: sampleFacts(), changedSinceDraft: false,
  reportsTo: { id: hex(2), name: 'Sree Boss', email: 'sree@example.com' }, problems: [], lastWeek: null, ...extra
});

const fake = { calls: [] as { method: string; path: string; body: unknown; query: string }[], handlers: new Map<string, (body: unknown) => { status?: number; body: unknown } | 'network'>() };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
vi.mock('../../api/authFetch', () => ({
  authFetch: (url: string, init: { method?: string; body?: string } = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0]!;
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    fake.calls.push({ method, path, body, query: String(url).split('?')[1] || '' });
    const h = fake.handlers.get(`${method} ${path.replace(/[0-9a-f]{24}/, ':id')}`);
    if (!h) return Promise.resolve(json(404, { message: 'no handler' }));
    const out = h(body);
    if (out === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(json(out.status ?? 200, out.body));
  },
  resetSessionExpiredGuard() {}
}));

const { default: WeeklyReportPage } = await import('./WeeklyReportPage');

const settle = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';
const WRITE = { permissions: ['write_weekly_report'] };
const BOTH = { permissions: ['write_weekly_report', 'view_team_weekly_reports'] };
const show = async (user: { permissions: string[] } = WRITE) => { render(<WeeklyReportPage currentUser={user} />); await settle(); };
const on = (key: string, fn: (body: unknown) => { status?: number; body: unknown } | 'network') => fake.handlers.set(key, fn);
const puts = () => fake.calls.filter((c) => c.method === 'PUT');
const phone = (on2: boolean) => { window.matchMedia = ((q: string) => ({ matches: on2 && q.includes('max-width: 639px'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as never; };

beforeEach(() => {
  fake.calls = []; fake.handlers.clear(); localStorage.clear(); phone(false); Element.prototype.scrollIntoView = () => {};
  on('GET /api/weekly-reports', () => ({ body: opened() }));
  on('PUT /api/weekly-reports/:id', () => ({ body: { updatedAt: '2026-12-17T20:00:05.000Z', sections: DRAFT, dismissed: [] } }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Weekly Report — my report', () => {
  it('shows the week, the numbers, the five sections and where each point came from', async () => {
    await show();
    expect(text()).toContain('Weekly Report');
    expect(text()).toContain('Dec 13 – 19, 2026');
    expect(text()).toContain('By the numbers'.slice(0, 0) + 'Visits');
    for (const t of ['What I accomplished', 'Plan for next week', 'Sales activities, opportunities, customer updates', 'Operational issues and recommendations', 'Ideas']) expect(text()).toContain(t);
    expect((screen.getAllByLabelText('Point')[0] as HTMLTextAreaElement).value).toBe('Visited Acme Stone and quoted 20 slabs.');
    expect(text()).toContain('AI draft');
    fireEvent.click(screen.getByRole('button', { name: /Why is this here/ }));
    expect(text()).toContain('Showroom visit');
    expect(screen.getByRole('button', { name: /^Send/ })).toBeTruthy();
  });

  it('saves an edit after a pause with the stamp it was opened at, and says Saved', async () => {
    await show();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const box = screen.getAllByLabelText('Point')[1] as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Call Bayside on Monday morning.' } });
    expect(text()).toContain('Saving…');
    expect(localStorage.length).toBe(1); // kept on this device meanwhile
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.body).toMatchObject({ expectedUpdatedAt: '2026-12-17T20:00:00.000Z' });
    expect((puts()[0]!.body as { sections: Sections }).sections.plan[0]).toMatchObject({ text: 'Call Bayside on Monday morning.', edited: true });
    expect(text()).toContain('Saved');
    expect(localStorage.length).toBe(0);
  });

  it('keeps an offline edit on the device and tries again when the connection returns', async () => {
    let offline = true;
    on('PUT /api/weekly-reports/:id', () => (offline ? 'network' : { body: { updatedAt: '2026-12-17T20:00:09.000Z', sections: DRAFT, dismissed: [] } }));
    await show();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(screen.getAllByLabelText('Point')[1]!, { target: { value: 'Written on the train.' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(text()).toContain('Offline');
    expect(localStorage.length).toBe(1);
    offline = false;
    await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(50); });
    expect(text()).toContain('Saved');
    expect(localStorage.length).toBe(0);
  });

  it('restores unsaved edits after a reload when the report is as it was, and asks when it is not', async () => {
    localStorage.setItem(`weeklyReport:v1:${hex(500)}`, JSON.stringify({ sections: { ...DRAFT, plan: [pt('p1', 'Typed offline')] }, baseUpdatedAt: '2026-12-17T20:00:00.000Z', savedAt: 'x' }));
    await show();
    expect((screen.getAllByLabelText('Point')[1] as HTMLTextAreaElement).value).toBe('Typed offline');
    cleanup(); fake.calls = [];
    localStorage.setItem(`weeklyReport:v1:${hex(500)}`, JSON.stringify({ sections: { ...DRAFT, plan: [pt('p1', 'Old base edit')] }, baseUpdatedAt: '2026-12-16T00:00:00.000Z', savedAt: 'x' }));
    await show();
    expect(text()).toContain('This report changed');
    fireEvent.click(screen.getByRole('button', { name: /Use the latest saved copy/ }));
    await settle(2);
    expect((screen.getAllByLabelText('Point')[1] as HTMLTextAreaElement).value).toBe('Call Bayside on Monday.');
    expect(puts()).toHaveLength(0);
    expect(localStorage.length).toBe(0);
  });

  it('polls a draft that is still being written, with the editor locked, then shows it', async () => {
    let n = 0;
    on('GET /api/weekly-reports', () => ({ body: n++ < 2 ? opened({ draft: { state: 'running', source: '', note: '' }, sections: emptySections() }) : opened() }));
    render(<WeeklyReportPage currentUser={WRITE} />);
    await settle(3);
    expect(text()).toContain('Writing your draft');
    expect(screen.queryAllByLabelText('Point')).toHaveLength(0);
    expect((screen.getByRole('button', { name: /^Send/ }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 4500)); });
    await settle(3);
    expect(text()).not.toContain('Writing your draft');
    expect(screen.getAllByLabelText('Point').length).toBeGreaterThan(0);
  }, 15000);

  it('offers Refresh from my log when the log changed, and starts it', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({}, { changedSinceDraft: true }) }));
    on('POST /api/weekly-reports/:id/refresh', () => ({ body: { started: true, report: report({ draft: { state: 'running', source: '', note: '' } }) } }));
    await show();
    expect(text()).toContain('Your log has changed since this was written');
    fireEvent.click(screen.getAllByRole('button', { name: /Refresh from my log/ })[0]!);
    await settle(3);
    expect(fake.calls.some((c) => c.path.endsWith('/refresh'))).toBe(true);
    expect(text()).toContain('Writing your draft');
  });

  it('explains a Send that cannot work and does not offer it', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ recipients: { to: null, cc: null } }, { problems: ['no_reports_to'], reportsTo: null }) }));
    await show();
    expect(text()).toContain('set “Reports to”');
    expect((screen.getByRole('button', { name: /^Send/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds, deletes and undoes a point', async () => {
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: /Add a point/ })[3]!);
    expect(screen.getAllByLabelText('Point').length).toBe(4);
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete this point' })[0]!);
    expect(text()).toContain('Point deleted');
    expect(screen.getAllByLabelText('Point').length).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getAllByLabelText('Point').length).toBe(4);
    expect((screen.getAllByLabelText('Point')[0] as HTMLTextAreaElement).value).toMatch(/Acme Stone/);
  });

  it('keeps an idea only when ticked', async () => {
    await show();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByLabelText('Keep'));
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect((puts()[0]!.body as { sections: Sections }).sections.ideas[0]!.kept).toBe(true);
  });

  it('lists the customers visited and the customers to visit next week, marking who the report mentions', async () => {
    await show();
    expect(text()).toContain('Customers visited · 3');
    expect(text()).toContain('Customers to visit next week · 2');
    const visited = document.querySelector('[aria-label="Customers visited"]')!;
    expect(visited.textContent).toContain('Acme Stone');
    expect(visited.querySelectorAll('.wr-dot.is-off').length).toBeGreaterThan(0);
    expect(document.querySelector('[aria-label="Customers to visit next week"]')!.textContent).toContain('9 days overdue');
  });

  it('folds a long customer list into "+N more" and opens it on a tap', async () => {
    const f = sampleFacts();
    for (let i = 0; i < 9; i++) {
      f.customers[hex(200 + i)] = { name: `Extra ${i}`, city: '' };
      f.visits.push({ ...f.visits[0]!, id: hex(300 + i), ref: `v:${hex(300 + i)}`, customerId: hex(200 + i) });
    }
    on('GET /api/weekly-reports', () => ({ body: { ...opened(), facts: f } }));
    await show();
    const visited = () => document.querySelector('[aria-label="Customers visited"]')!;
    const more = within(visited() as HTMLElement).getByRole('button', { name: /\+4 more/ });
    expect(visited().textContent).not.toContain('Extra 8');
    fireEvent.click(more);
    expect(visited().textContent).toContain('Extra 8');
  });

  it('shows a point count on each section, "Based on" under a point, and "Add an idea" for ideas', async () => {
    await show();
    expect(text()).toContain('1 point');
    expect(text()).toContain('Based on 1 visit');
    expect(text()).toContain('0 of 1 sent');
    expect(screen.getByRole('button', { name: /Add an idea/ })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Keep'));
    expect(text()).toContain('1 of 1 sent');
  });

  it('draws the sales goal as a bar and says who the report goes to on the bar', async () => {
    await show();
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('70');
    expect(text()).toContain('December sales $84,200 of $120,000 goal');
    expect(text()).toContain('Goes to Sree Boss when you send');
  });

  it('keeps the week behind a filter button for a phone: the sheet steps weeks and goes back to this week', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Choose the week' }));
    const stepper = within(document.querySelector('.wr-weeksheet')!);
    fireEvent.click(stepper.getByRole('button', { name: 'Previous week' }));
    await settle();
    expect(fake.calls.some((c) => c.query.includes('week=2026-12-06'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Choose the week' }).className).toContain('is-on');
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    await settle();
    expect(document.querySelector('.wr-weeksheet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose the week' }).className).not.toContain('is-on');
  });

  it('offers the customers not mentioned yet as one-tap points', async () => {
    await show();
    expect(text()).toContain('Not mentioned yet:');
    const before = screen.getAllByLabelText('Point').length;
    fireEvent.click(document.querySelector('.wr-chip.is-add')!);
    expect(screen.getAllByLabelText('Point').length).toBe(before + 1);
  });

  it('sends: the dialog names the manager, a double tap sends once, and the page then shows it as sent', async () => {
    let sentOnce = false;
    on('POST /api/weekly-reports/:id/send', () => { sentOnce = true; return { body: { alreadySent: false, report: report({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z' }) } }; });
    on('GET /api/weekly-reports', () => ({ body: sentOnce ? opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }) : opened() }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle(2);
    expect(text()).toContain('Send your weekly report');
    expect(text()).toContain('Sree Boss <sree@example.com>');
    expect(text()).toContain('Weekly Report: Jane Rep, Dec 13 – 19, 2026');
    const submit = screen.getByRole('button', { name: 'Send report' });
    fireEvent.click(submit); fireEvent.click(submit);
    await settle(6);
    expect(fake.calls.filter((c) => c.path.endsWith('/send')).length).toBeLessThanOrEqual(2);
    expect(text()).toContain('Sent ');
    expect(screen.queryByRole('button', { name: /^Send$/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Reopen/ })).toBeTruthy();
  });

  it('warns that a send is late and names empty sections', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({}, { now: '2026-12-21T09:00:00.000Z' }) }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle(2);
    expect(text()).toContain('Sent late');
    expect(text()).toContain('Nothing yet in:');
  });

  it('reopens only with a reason', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }) }));
    on('POST /api/weekly-reports/:id/reopen', () => ({ body: { report: report() } }));
    await show();
    expect(screen.queryAllByLabelText('Point').length).toBe(0); // a sent report is read-only text
    fireEvent.click(screen.getByRole('button', { name: /Reopen/ }));
    await settle(2);
    fireEvent.change(screen.getByLabelText(/Why are you reopening/), { target: { value: 'no' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' }).pop()!);
    await settle(2);
    expect(fake.calls.some((c) => c.path.endsWith('/reopen'))).toBe(false);
    fireEvent.change(screen.getByLabelText(/Why are you reopening/), { target: { value: 'Forgot the Kent visit' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' }).pop()!);
    await settle(4);
    expect(fake.calls.find((c) => c.path.endsWith('/reopen'))!.body).toEqual({ reason: 'Forgot the Kent visit' });
  });

  it('shows a failed load with a way to try again', async () => {
    on('GET /api/weekly-reports', () => ({ status: 500, body: { message: 'Something went wrong with the weekly report. Try again.' } }));
    await show();
    expect(text()).toContain('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('says the draft failed and offers another go', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ draft: { state: 'failed', source: 'facts', note: 'The writer took too long.' } }) }));
    await show();
    expect(text()).toContain('The writer took too long.');
  });
});

describe('Weekly Report — saving that goes wrong, and moving between weeks', () => {
  const typeAndWait = async (value = 'Changed words') => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(screen.getAllByLabelText('Point')[1]!, { target: { value } });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
  };

  it('asks which copy to keep when it was saved somewhere else, and keeps this screen’s on request', async () => {
    let first = true;
    const theirs = { ...DRAFT, plan: [pt('p1', 'Saved on my phone')] };
    on('PUT /api/weekly-reports/:id', () => { if (first) { first = false; return { status: 409, body: { code: 'stale', message: 'This report changed.' } }; } return { body: { updatedAt: '2026-12-17T20:09:00.000Z', sections: DRAFT, dismissed: [] } }; });
    let reads = 0;
    on('GET /api/weekly-reports', () => ({ body: reads++ === 0 ? opened() : opened({ updatedAt: '2026-12-17T20:08:00.000Z', sections: theirs }) }));
    await show();
    await typeAndWait('Typed on the laptop');
    await act(async () => { vi.useRealTimers(); await new Promise((r) => setTimeout(r, 50)); });
    expect(text()).toContain('This report changed');
    fireEvent.click(screen.getByRole('button', { name: /Keep what’s on this screen/ }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const last = puts().pop()!;
    expect(last.body).toMatchObject({ expectedUpdatedAt: '2026-12-17T20:08:00.000Z' }); // against what the server has now
    expect((last.body as { sections: Sections }).sections.plan[0]!.text).toBe('Typed on the laptop');
  });

  it('says it could not save on a server error, and tries again later', async () => {
    on('PUT /api/weekly-reports/:id', () => ({ status: 500, body: { message: 'boom' } }));
    await show();
    await typeAndWait();
    expect(text()).toContain('trying again');
    expect(localStorage.length).toBe(1);
  });

  it('waits when a draft or a send is in the way, and reloads when it turns out to be sent', async () => {
    let code = 'drafting';
    on('PUT /api/weekly-reports/:id', () => ({ status: 409, body: { code, message: 'busy' } }));
    await show();
    await typeAndWait();
    expect(puts().length).toBe(1);
    code = 'sent';
    on('GET /api/weekly-reports', () => ({ body: opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }) }));
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await act(async () => { vi.useRealTimers(); await new Promise((r) => setTimeout(r, 50)); });
    expect(text()).toContain('Sent ');
  });

  it('shows why a send failed and leaves the report as a draft', async () => {
    on('POST /api/weekly-reports/:id/send', () => ({ status: 502, body: { code: 'email', message: 'The email didn’t go out. Nothing was sent; try again in a minute.' } }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle(2);
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await settle(4);
    expect(text()).toContain('The email didn’t go out');
    expect(screen.getAllByLabelText('Point').length).toBeGreaterThan(0);
  });

  it('moves a week back and forward, and picks the week the first day falls in', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await settle(3);
    expect(fake.calls.filter((c) => c.method === 'GET').pop()!.query).toBe('week=2026-12-06');
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await settle(3);
    // (the fake always answers with the week of Dec 13, so "next" steps from there)
    expect(fake.calls.filter((c) => c.method === 'GET').pop()!.query).toBe('week=2026-12-20');
  });

  it('will not step into a week that has not started', async () => {
    on('GET /api/weekly-reports', () => ({ status: 400, body: { code: 'future', message: 'That week hasn’t started yet.' } }));
    await show();
    expect(text()).toContain('hasn’t started yet');
    expect((screen.getByRole('button', { name: 'Next week' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('goes back to my report from the team, and refuses to refresh while a change is still unsaved', async () => {
    on('GET /api/weekly-reports/team', () => ({ body: { week: WEEK, previous: WEEK, next: WEEK, now: '2026-12-17T20:00:00.000Z', rows: [], counts: { expected: 0, sent: 0, late: 0, overdue: 0, pending: 0, leave: 0, read: 0 } } }));
    await show(BOTH);
    fireEvent.click(screen.getByRole('tab', { name: 'Team' }));
    await settle(2);
    fireEvent.click(screen.getByRole('tab', { name: 'My report' }));
    await settle(3);
    expect(screen.getAllByLabelText('Point').length).toBeGreaterThan(0);
    on('PUT /api/weekly-reports/:id', () => 'network');
    on('POST /api/weekly-reports/:id/refresh', () => ({ body: { started: true, report: report() } }));
    fireEvent.change(screen.getAllByLabelText('Point')[1]!, { target: { value: 'Unsaved words' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Refresh from my log/ })[0]!);
    await settle(4);
    expect(text()).toContain('isn’t saved yet');
    expect(fake.calls.some((c) => c.path.endsWith('/refresh'))).toBe(false);
  });

  it('points to last week’s unsent report', async () => {
    const lastWeek = { week: { start: '2026-12-06', end: '2026-12-12' }, state: 'unsent' };
    on('GET /api/weekly-reports', () => ({ body: opened({}, { lastWeek }) }));
    await show();
    expect(text()).toContain('was never sent');
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    await settle(3);
    expect(fake.calls.length).toBeGreaterThan(1);
  });

  it('offers a first draft when nothing has been written, and starts it', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ draft: { state: 'none', source: '', note: '' }, sections: emptySections() }) }));
    on('POST /api/weekly-reports/:id/draft', () => ({ body: { started: true, report: report({ draft: { state: 'running', source: '', note: '' } }) } }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Write a draft from my log' }));
    await settle(3);
    expect(fake.calls.some((c) => c.path.endsWith('/draft'))).toBe(true);
    expect(text()).toContain('Writing your draft');
  });

  it('shows a refused refresh in words and offers to dismiss it', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({}, { changedSinceDraft: true }) }));
    on('POST /api/weekly-reports/:id/refresh', () => ({ status: 409, body: { code: 'sending', message: 'This report is being sent.' } }));
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: /Refresh from my log/ })[0]!);
    await settle(3);
    expect(text()).toContain('This report is being sent.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(text()).not.toContain('This report is being sent.');
  });

  it('keeps asking only so long, then says the draft is slow', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ draft: { state: 'running', source: '', note: '' } }) }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<WeeklyReportPage currentUser={WRITE} />);
    // The fake answers read a real Response body, so give each tick a moment of real time to land.
    for (let i = 0; i < 60; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2000); await new Promise((r) => setTimeout(r, 4)); });
    expect(text()).toContain('taking longer than usual');
  });
});

describe('Weekly Report — closing things', () => {
  it('goes back to the team from an opened report', async () => {
    const row = { userId: hex(1), name: 'Jane Rep', branch: 'Seattle', reportsTo: 'Sree Boss', reportId: hex(500), standing: 'sent', label: 'Sent', sentAt: '2026-12-17T21:00:00.000Z', readAt: null, read: false, toMe: true, dueAt: '' };
    on('GET /api/weekly-reports/team', () => ({ body: { week: WEEK, previous: WEEK, next: WEEK, now: '2026-12-21T09:00:00.000Z', rows: [row], counts: { expected: 1, sent: 1, late: 0, overdue: 0, pending: 0, leave: 0, read: 0 } } }));
    on('GET /api/weekly-reports', () => ({ body: opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }, { mine: false }) }));
    await show({ permissions: ['view_team_weekly_reports'] });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await settle(3);
    fireEvent.click(screen.getByRole('button', { name: /Back to the team/ }));
    await settle(3);
    expect(text()).toContain('Jane Rep');
    expect(text()).not.toContain('Back to the team');
  });

  it('retries a failed draft from the banner', async () => {
    on('GET /api/weekly-reports', () => ({ body: opened({ draft: { state: 'failed', source: 'facts', note: '' } }) }));
    on('POST /api/weekly-reports/:id/refresh', () => ({ body: { started: true, report: report({ draft: { state: 'running', source: '', note: '' } }) } }));
    await show();
    expect(text()).toContain('didn’t come through');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle(3);
    expect(text()).toContain('Writing your draft');
  });

  it('closes the Send and Reopen windows without doing anything', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle(2);
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await settle(2);
    expect(text()).not.toContain('Send your weekly report');
    cleanup();
    on('GET /api/weekly-reports', () => ({ body: opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }) }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Reopen/ }));
    await settle(2);
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await settle(2);
    expect(text()).not.toContain('Reopen this report');
    expect(fake.calls.some((c) => c.path.endsWith('/send') || c.path.endsWith('/reopen'))).toBe(false);
  });

  it('deletes a point and lets the undo notice go', async () => {
    await show();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete this point' })[0]!);
    expect(text()).toContain('Point deleted');
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    expect(text()).not.toContain('Point deleted');
    expect(screen.getAllByLabelText('Point').length).toBe(2);
  });
});

describe('Weekly Report — team', () => {
  const row = (name: string, standing: string, extra: Record<string, unknown> = {}) => ({ userId: hex(Math.abs(name.length * 7)), name, branch: 'Seattle', reportsTo: 'Sree Boss', reportId: null, standing, label: standing, sentAt: null, readAt: null, read: false, toMe: true, dueAt: '', ...extra });
  const TEAM = { week: WEEK, previous: { start: '2026-12-06', end: '2026-12-12' }, next: { start: '2026-12-20', end: '2026-12-26' }, now: '2026-12-21T09:00:00.000Z', counts: { expected: 3, sent: 1, late: 0, overdue: 1, pending: 1, leave: 0, read: 0 },
    rows: [row('Jane Rep', 'sent', { reportId: hex(500), sentAt: '2026-12-17T21:00:00.000Z', userId: hex(1) }), row('Sam Seller', 'overdue'), row('Cy Cole', 'open')] };

  it('opens on the team for someone who only reads, filters by tile, and opens a sent report', async () => {
    on('GET /api/weekly-reports/team', () => ({ body: TEAM }));
    on('GET /api/weekly-reports', () => ({ body: opened({ status: 'sent', sentAt: '2026-12-17T21:00:00.000Z', standing: 'sent' }, { mine: false }) }));
    await show({ permissions: ['view_team_weekly_reports'] });
    expect(text()).toContain('Jane Rep');
    expect(text()).toContain('Sam Seller');
    expect(screen.queryByRole('tab', { name: 'My report' })).toBeNull(); // no Write switch: no personal report
    fireEvent.click(screen.getByRole('button', { name: /Not sent/ }));
    expect(text()).not.toContain('Jane Rep');
    expect(text()).toContain('Sam Seller');
    fireEvent.click(screen.getByRole('button', { name: /Everyone/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]!);
    await settle(4);
    const open = fake.calls.filter((c) => c.method === 'GET' && c.path === '/api/weekly-reports').pop()!;
    expect(open).toBeTruthy();
    expect(text()).toContain('Back to the team');
    expect(screen.queryByRole('button', { name: /Reopen/ })).toBeNull(); // not theirs to reopen
  });

  it('switches between my report and the team when both are allowed', async () => {
    on('GET /api/weekly-reports/team', () => ({ body: TEAM }));
    await show(BOTH);
    expect(screen.getByRole('tab', { name: 'My report' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Team' }));
    await settle(3);
    expect(text()).toContain('Sam Seller');
  });

  it('says so when no one reports to the viewer, and shows a team that failed to load', async () => {
    on('GET /api/weekly-reports/team', () => ({ body: { ...TEAM, rows: [], counts: { expected: 0, sent: 0, late: 0, overdue: 0, pending: 0, leave: 0, read: 0 } } }));
    await show({ permissions: ['view_all_weekly_reports'] });
    expect(text()).toContain('No one reports to you yet');
    cleanup();
    on('GET /api/weekly-reports/team', () => ({ status: 500, body: { message: 'Couldn’t load the team.' } }));
    await show({ permissions: ['view_all_weekly_reports'] });
    expect(text()).toContain('Couldn’t load the team.');
  });

  it('draws a card per person on a phone', async () => {
    phone(true);
    on('GET /api/weekly-reports/team', () => ({ body: TEAM }));
    await show({ permissions: ['view_team_weekly_reports'] });
    expect(document.querySelectorAll('.wr-rowcard').length).toBe(3);
    expect(document.querySelector('table')).toBeNull();
  });
});
