// @vitest-environment jsdom
// Opening an Email Log row (2026-12-22): the message is asked for only then, drawn in a frame that runs no script and loads
// nothing, with a Plain text view; a cleared, withheld, too-big or failed read says so. The API is a fake keyed on the URL.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const ROW = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', sentAt: new Date(2026, 11, 22, 1, 0).toISOString(), recipients: [{ address: 'kent@example.com', role: 'to' }, { address: 'ops@example.com', role: 'cc' }], subject: 'Daily Report: Kent', kind: 'daily_report', result: 'sent', error: '', runtime: 'lambda:jobs' };
const KEPT = { state: 'kept', note: '', html: '<h1>Kent</h1><p>12 slabs delivered</p>', text: '', truncated: false, keptUntil: new Date(2027, 0, 21, 1, 0).toISOString() };
const fake = { asked: [] as string[], message: KEPT as Record<string, unknown>, failDetail: false };
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string) => {
  const u = new URL(String(url), 'http://localhost');
  fake.asked.push(u.pathname);
  if (u.pathname !== '/api/email-log') {
    if (fake.failDetail) return json({ message: 'Couldn’t load that email.' }, 500);
    return json({ email: ROW, message: fake.message });
  }
  return json({ total: 1, page: 1, limit: 50, summary: { total: 1, failed: 0, byKind: { daily_report: 1 } }, rows: [ROW] });
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string) => answer(u), resetSessionExpiredGuard() {} }));

const { default: EmailLogPage } = await import('./EmailLogPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';
const phone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('max-width: 639px'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as never;
};
const show = async () => { render(<EmailLogPage currentUser={{ permissions: ['view_email_log'] }} />); await settle(); };
const open = async () => { fireEvent.click(screen.getByRole('button', { name: 'Daily Report: Kent' })); await settle(); };

beforeEach(() => { fake.asked = []; fake.message = KEPT; fake.failDetail = false; phone(false); Element.prototype.scrollIntoView = () => {}; });
afterEach(cleanup);

describe('opening an email', () => {
  it('names everyone it went to, To and Cc on their own lines', async () => {
    await show();
    await open();
    const dts = [...document.querySelectorAll('.elm-facts dt')].map((e) => e.textContent);
    expect(dts).toContain('To');
    expect(dts).toContain('Cc');
    const value = (label: string) => [...document.querySelectorAll('.elm-facts > div')].find((d) => d.querySelector('dt')?.textContent === label)?.querySelector('dd')?.textContent;
    expect(value('To')).toBe('kent@example.com');
    expect(value('Cc')).toBe('ops@example.com');
  });

  it('asks for the message only when a row is opened', async () => {
    await show();
    expect(fake.asked).toEqual(['/api/email-log']);
    await open();
    expect(fake.asked).toContain(`/api/email-log/${ROW.id}`);
  });

  it('draws the message in a sandboxed frame that loads nothing, with who, when and the date it goes', async () => {
    await show(); await open();
    const frame = document.querySelector('iframe.elm-frame') as HTMLIFrameElement;
    expect(frame).toBeTruthy();
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    const doc = frame.getAttribute('srcdoc')!;
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('<p>12 slabs delivered</p>');
    expect(text()).toContain('kent@example.com');
    expect(text()).toContain('Daily Report');
    expect(text()).toContain('AWS · jobs');
    expect(text()).toContain('Kept until Jan 21, 2027.');
    expect(text()).toContain('Pictures and links from the internet are switched off here.');
  });

  it('shows the words alone in Plain text', async () => {
    await show(); await open();
    fireEvent.click(screen.getByRole('radio', { name: 'Plain text' }));
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('.elm-text')?.textContent).toBe('Kent\n12 slabs delivered');
  });

  it('opens from a click anywhere on the row too, and closes', async () => {
    await show();
    fireEvent.click(screen.getByText('kent@example.com'));
    await settle();
    expect(document.querySelector('iframe.elm-frame')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await settle();
    expect(document.querySelector('iframe.elm-frame')).toBeNull();
  });

  it('says when the message was cleared, or never kept, and draws no frame', async () => {
    for (const [state, note] of [['cleared', 'The message was cleared 30 days after it was sent. Only the subject is kept.'],
      ['withheld', 'This email holds a sign-in or password link, so its message is never kept.']] as const) {
      fake.message = { state, note, html: '', text: '', truncated: false, keptUntil: null };
      await show(); await open();
      expect(text()).toContain(note);
      expect(document.querySelector('iframe')).toBeNull();
      expect(document.querySelector('.elm-text')).toBeNull();
      cleanup();
    }
  });

  it('shows the words of an email too big to keep whole', async () => {
    fake.message = { state: 'kept', note: '', html: '', text: 'Just the words', truncated: true, keptUntil: KEPT.keptUntil };
    await show(); await open();
    expect(text()).toContain('This email was too big to keep whole');
    expect(document.querySelector('.elm-text')?.textContent).toBe('Just the words');
    expect(screen.queryByRole('radio', { name: 'Plain text' })).toBeNull();
  });

  it('says so plainly when the message can not be loaded', async () => {
    fake.failDetail = true;
    await show(); await open();
    expect(screen.getByRole('alert').textContent).toBe('Couldn’t load that email.');
    expect(text()).toContain('kent@example.com'); // the row's own facts still show
  });

  it('opens from a card on a phone', async () => {
    phone(true);
    await show();
    fireEvent.click(document.querySelector('.el-card')!);
    await settle();
    expect(document.querySelector('iframe.elm-frame')).toBeTruthy();
  });
});
