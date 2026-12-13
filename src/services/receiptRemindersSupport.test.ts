// Helpers of the reminder sender that the delivery tests don't reach: the site address, the phone lookup and its failure,
// who can't be reached, and the email's layouts (bare or full, grouped by bank or plain, with or without a total or a button).
import { afterEach, describe, expect, it, vi } from 'vitest';

const { devicesFor } = vi.hoisted(() => ({ devicesFor: vi.fn() }));
vi.mock('../db/pushDevices/index.ts', () => ({ devicesFor }));
vi.mock('./apns.ts', () => ({ sendPushToUsers: vi.fn() }));

import { phoneSetOf, reminderEmailHtml, siteBase, unreachable } from './receiptReminders.ts';
import { staffIndex, type EmailWords } from '../utils/receiptReminders.ts';

afterEach(() => { vi.unstubAllEnvs(); devicesFor.mockReset(); });

describe('siteBase', () => {
  it('prefers the caller\'s origin, then FRONTEND_URL, then Render\'s, and drops trailing slashes', () => {
    vi.stubEnv('FRONTEND_URL', 'https://front.test//');
    vi.stubEnv('RENDER_EXTERNAL_URL', 'https://render.test');
    expect(siteBase('https://me.test/')).toBe('https://me.test');
    expect(siteBase()).toBe('https://front.test');
    vi.stubEnv('FRONTEND_URL', '');
    expect(siteBase()).toBe('https://render.test');
    vi.stubEnv('RENDER_EXTERNAL_URL', '');
    expect(siteBase()).toBe('');
  });
});

describe('phoneSetOf', () => {
  it('is an empty set for nobody, without asking anyone', async () => {
    const phonesOf = vi.fn();
    expect(await phoneSetOf([], { phonesOf })).toEqual(new Set());
    expect(phonesOf).not.toHaveBeenCalled();
  });

  it('uses the sender\'s lookup', async () => {
    expect(await phoneSetOf(['a', 'b'], { phonesOf: async () => ['a'] })).toEqual(new Set(['a']));
  });

  it('reads the registered devices when no lookup is given, one entry per person', async () => {
    devicesFor.mockResolvedValue([{ userId: 'a' }, { userId: 'a' }, { userId: 'b' }]);
    expect(await phoneSetOf(['a', 'b', 'c'])).toEqual(new Set(['a', 'b']));
    expect(devicesFor).toHaveBeenCalledWith(['a', 'b', 'c']);
  });

  it('answers null (nobody ruled out) when the lookup throws, with an Error or without one', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await phoneSetOf(['a'], { phonesOf: async () => { throw new Error('db down'); } })).toBeNull();
    expect(await phoneSetOf(['a'], { phonesOf: async () => { throw 'plain'; } })).toBeNull();
    expect(quiet).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });
});

describe('unreachable', () => {
  const staff = staffIndex([
    { _id: 'u1', displayName: 'Ann Lee', email: 'ann@x.test', role: 'sales_rep', isActive: true },
    { _id: 'u2', displayName: 'Bob Roe', email: '  ', role: 'sales_rep', isActive: true },
    { _id: 'u3', displayName: 'Cy Dee', email: null, role: 'sales_rep', isActive: true }
  ]);

  it('names who has no email address and who has no phone with the app', async () => {
    const r = await unreachable({ email: ['u1', 'u2', 'u3'], push: ['u1', 'u2'] }, staff, { phonesOf: async () => ['u1'] });
    expect(r).toEqual({ noEmail: ['Bob Roe', 'Cy Dee'], noPhone: ['Bob Roe'] });
  });

  it('skips the phone lookup when nobody is to be pushed', async () => {
    const phonesOf = vi.fn();
    expect(await unreachable({ email: ['u1'], push: [] }, staff, { phonesOf })).toEqual({ noEmail: [], noPhone: [] });
    expect(phonesOf).not.toHaveBeenCalled();
  });

  it('reads the registered devices by default, and names nobody when that fails', async () => {
    devicesFor.mockResolvedValueOnce([{ userId: 'u2' }]);
    expect((await unreachable({ email: [], push: ['u1', 'u2'] }, staff)).noPhone).toEqual(['Ann Lee']);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    devicesFor.mockRejectedValueOnce(new Error('down'));
    expect((await unreachable({ email: [], push: ['u1'] }, staff)).noPhone).toEqual([]);
    devicesFor.mockRejectedValueOnce('plain');
    expect((await unreachable({ email: [], push: ['u1'] }, staff)).noPhone).toEqual([]);
    quiet.mockRestore();
  });
});

describe('reminderEmailHtml', () => {
  const words: EmailWords = {
    subject: 'Pending CC Receipts', headline: 'Receipts need you', intro: 'Plain intro', lines: [],
    rows: [{ title: 'Costco', sub: 'Nov 3 · 5 days', amount: '$10.00', note: 'No receipt uploaded yet' }, { title: 'Shell', sub: '', amount: '$5.00' }],
    total: '$15.00', message: 'Please do <it> today', button: 'Review receipts',
    greeting: 'Hi Sam,', paras: ['You have **2 CC Receipts** pending.', 'Second para'], actions: [{ who: 'Maria', what: 'upload them' }]
  };

  it('the bare layout has no logo or headline; the full one has both', () => {
    expect(reminderEmailHtml(words, 'https://x.test/go', { bare: true })).not.toContain('EASY SURFACES');
    expect(reminderEmailHtml(words, 'https://x.test/go', { bare: true })).not.toContain('Receipts need you');
    const full = reminderEmailHtml(words, 'https://x.test/go');
    expect(full).toContain('EASY SURFACES');
    expect(full).toContain('Receipts need you');
  });

  it('writes the greeting, bold marks, actions, an escaped message, rows with notes, the total and the button', () => {
    const html = reminderEmailHtml(words, 'https://x.test/go?a=1&b=2', { bare: true });
    expect(html).toContain('Hi Sam,');
    expect(html).toContain('<strong style="font-weight:700;color:#0f172a">2 CC Receipts</strong>');
    expect(html).toContain('Maria:</span> upload them');
    expect(html).toContain('Please do &lt;it&gt; today');
    expect(html).toContain('No receipt uploaded yet');
    expect(html).toContain('2 receipts');
    expect(html).toContain('$15.00');
    expect(html).toContain('href="https://x.test/go?a=1&amp;b=2"');
    expect(html).toContain('Review receipts');
  });

  it('falls back to the plain intro, and leaves out the message, total, greeting and button when there are none', () => {
    const html = reminderEmailHtml({ ...words, paras: undefined, actions: undefined, greeting: undefined, message: '', total: '' }, '', { bare: true });
    expect(html).toContain('Plain intro');
    expect(html).not.toContain('border-left:3px solid #c9a227');
    expect(html).not.toContain('2 receipts');
    expect(html).not.toContain('Review receipts');
    expect(html).not.toContain('Hi Sam');
  });

  it('groups the rows under a heading per bank, with or without a total', () => {
    const groups = [
      { heading: 'Amex · 1 receipt', amount: '$10.00', rows: [words.rows[0]!] },
      { heading: 'Encore · 1 receipt', amount: '$5.00', rows: [words.rows[1]!] }
    ] as EmailWords['groups'];
    const withTotal = reminderEmailHtml({ ...words, groups }, 'https://x.test', { bare: true });
    expect(withTotal).toContain('Amex · 1 receipt');
    expect(withTotal).toContain('Encore · 1 receipt');
    const noTotal = reminderEmailHtml({ ...words, groups, total: '' }, 'https://x.test', { bare: true });
    expect(noTotal).toContain('Encore · 1 receipt');
    expect(noTotal).not.toContain('2 receipts');
  });

  it('escapes a hostile name in a row', () => {
    const html = reminderEmailHtml({ ...words, rows: [{ title: '<script>x</script>', sub: '"q"', amount: "$1'" }] }, '', { bare: true });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&quot;q&quot;');
    expect(html).toContain('$1&#39;');
  });
});
