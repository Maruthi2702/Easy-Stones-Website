import { describe, it, expect } from 'vitest';
import { notifyAsked, notifyAnswered } from './receiptAskNotify.ts';

const expense = { holderName: 'Dan Ortiz', merchant: 'Shell', cents: 24000, date: '2026-11-20' };
const ask = { to: 'u-maria', toName: 'Maria Lopez', by: 'u-ann', byName: 'Ann Count', question: 'Which job was this <for>?', answer: 'The Kent job', answeredAt: null };

describe('asking about a receipt: push and email', () => {
  it('tells the person asked, with the question, by push and email', async () => {
    const pushes: unknown[] = [], mails: { to: string; subject: string; html: string }[] = [];
    await notifyAsked(expense, { ...ask, byName: 'Maria Lopez' }, {
      push: async (ids, m) => { pushes.push([ids, m]); }, email: async (o) => { mails.push(o); },
      findPerson: async (id) => ({ email: `${id}@x.test` }), base: 'https://app.test'
    });
    expect(pushes).toEqual([[['u-maria'], { title: 'Question about a receipt', body: 'Maria asked about Dan’s $240.00 receipt (Shell, Nov 20): Which job was this <for>?', path: '/sales?tab=card_receipts' }]]);
    expect(mails[0]).toMatchObject({ to: 'u-maria@x.test', subject: 'Question about Dan’s $240.00 receipt (Shell, Nov 20)' });
    expect(mails[0]!.html).toContain('Which job was this &lt;for&gt;?');
    expect(mails[0]!.html).toContain('https://app.test/sales?tab=card_receipts');
  });

  it('tells whoever asked when it is answered, and never throws when sending fails', async () => {
    const pushed: string[][] = [];
    await notifyAnswered(expense, ask, {
      push: async (ids) => { pushed.push(ids); throw new Error('apple down'); },
      email: async () => { throw new Error('smtp down'); }, findPerson: async () => ({ email: 'ann@x.test' })
    });
    expect(pushed).toEqual([['u-ann']]);
    // Someone with no email gets only the push.
    let mailed = false;
    await notifyAnswered(expense, ask, { push: async () => undefined, email: async () => { mailed = true; }, findPerson: async () => ({ email: '' }) });
    expect(mailed).toBe(false);
  });

  it('says a receipt came back, not approved, when the person asked returned it', async () => {
    const pushes: { title: string; body: string }[] = [], mails: { subject: string; html: string }[] = [];
    await notifyAnswered(expense, { ...ask, answer: 'Personal, not a job', declined: true }, {
      push: async (_ids, m) => { pushes.push(m); }, email: async (o) => { mails.push(o); }, findPerson: async () => ({ email: 'ann@x.test' })
    });
    expect(pushes[0]).toMatchObject({ title: 'Receipt returned to you' });
    expect(pushes[0]!.body).toContain('didn’t approve');
    expect(mails[0]!.subject).toMatch(/^Returned, not approved:/);
    expect(mails[0]!.html).toContain('Personal, not a job');
  });
});

describe('the email button opens the receipt (2026-12-17)', () => {
  it('names the receipt in the push and in the link when it has an id, and the page when it has none', async () => {
    const ID = '0123456789abcdef01234567';
    const pushes: { path: string }[] = [], mails: { html: string }[] = [];
    const deps = { push: async (_ids: string[], m: { path: string }) => { pushes.push(m); }, email: async (o: { html: string }) => { mails.push(o); }, findPerson: async () => ({ email: 'a@x.test' }), base: 'https://app.test/' };
    await notifyAsked({ ...expense, _id: ID }, ask, deps as never);
    expect(pushes[0]!.path).toBe(`/sales?tab=card_receipts&receipt=${ID}`);
    expect(mails[0]!.html).toContain(`https://app.test/sales?tab=card_receipts&amp;receipt=${ID}`);
    expect(mails[0]!.html).toContain('Open the receipt');
    await notifyAsked(expense, ask, deps as never);
    expect(pushes[1]!.path).toBe('/sales?tab=card_receipts');
    expect(mails[1]!.html).toContain('href="https://app.test/sales?tab=card_receipts"');
  });
});
