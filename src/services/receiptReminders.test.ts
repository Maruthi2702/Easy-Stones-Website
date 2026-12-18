// A reminder push counts as delivered only when a phone accepted it (review of 2026-11-30): the sender never throws, it answers
// { sent, failed }, and "handed over" used to be counted as "reached".
import { describe, it, expect, vi } from 'vitest';
import { deliverReminders } from './receiptReminders.ts';
import { staffIndex, type ReminderItem } from '../utils/receiptReminders.ts';
import { withSwitches } from '../testing/receiptSwitches.ts';

const staff = staffIndex([{ _id: 'u1', displayName: 'Maria Lopez', email: '', role: 'sales_rep', isActive: true }]);
const item = { expense: { id: 'e1', userId: 'u1', status: 'missing', merchant: 'Shell', cents: 4200, date: '2026-11-20' }, stage: 'day2' as const, email: [], push: ['u1'] };
const batches: ReminderItem[] = [item];

describe('deliverReminders: push', () => {
  it('counts a person reached only when a phone took it', async () => {
    const sendPush = vi.fn(async () => ({ sent: 1, failed: 0 }));
    const r = await deliverReminders(batches, staff, { senders: { sendPush } });
    expect(r).toMatchObject({ pushes: 1, failed: [] });
  });

  it('leaves them unreached when every phone refused, or none is registered, or push is not set up', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const answer of [{ sent: 0, failed: 1 }, { sent: 0, failed: 0 }, { sent: 0, failed: 0, configured: false }]) {
      const r = await deliverReminders(batches, staff, { senders: { sendPush: async () => answer } });
      expect(r).toMatchObject({ pushes: 0, failed: ['u1'] });
    }
    quiet.mockRestore();
  });

  it('treats a sender that threw or said nothing as not delivered', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await deliverReminders(batches, staff, { senders: { sendPush: async () => { throw new Error('down'); } } })).failed).toEqual(['u1']);
    expect((await deliverReminders(batches, staff, { senders: { sendPush: async () => undefined } })).failed).toEqual(['u1']);
    quiet.mockRestore();
  });
});

describe('deliverReminders: one email to everyone at once', () => {
  const people = staffIndex(([
    { _id: 'u1', displayName: 'Maria Lopez', email: 'maria@x.test', role: 'sales_rep', isActive: true },
    { _id: 'u2', displayName: 'Dana Whitfield', email: 'dana@x.test', role: 'manager', isActive: true },
    { _id: 'u3', displayName: 'Ann Count', email: 'ann@x.test', role: 'accounting', isActive: true },
    { _id: 'u4', displayName: 'Ray Ortiz', email: 'ray@x.test', role: 'sales_rep', isActive: true }
  ]).map(withSwitches));
  const mk = (id: string, userId: string, email: string[], push: string[] = []): ReminderItem =>
    ({ expense: { id, userId, holderName: userId === 'u1' ? 'Maria Lopez' : 'Ray Ortiz', status: 'missing', merchant: 'Shell', cents: 4200, date: '2026-11-20' }, stage: 'manual', email, push });
  const ok = () => vi.fn(async (_o: Record<string, unknown>) => ({ success: true }));

  it('sends ONE email: to the cardholder who has to act, the manager and Accounting copied, the sender copied once', async () => {
    const sendEmail = ok();
    const r = await deliverReminders([mk('e1', 'u1', ['u1', 'u2', 'u3']), mk('e2', 'u1', ['u1', 'u2', 'u3'])], people, { senderName: 'Karunakar', senderEmail: 'karunakar@x.test', senders: { sendEmail } });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: 'maria@x.test', cc: ['dana@x.test', 'ann@x.test', 'karunakar@x.test'] });
    expect(String(sendEmail.mock.calls[0]![0].subject)).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    expect(r).toMatchObject({ emails: 1, copied: true, failed: [] });
  });
  it('receipts waiting for approval go to the approver, with the cardholder copied', async () => {
    const sendEmail = ok();
    const waiting = { ...mk('e1', 'u1', ['u1', 'u3']), expense: { id: 'e1', userId: 'u1', holderName: 'Maria Lopez', status: 'waiting', merchant: 'Shell', cents: 4200, date: '2026-11-20' } };
    await deliverReminders([waiting], people, { senderName: 'Karunakar', link: 'https://x.test/r', senders: { sendEmail } });
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: 'ann@x.test', cc: 'maria@x.test' });
    expect(String(sendEmail.mock.calls[0]![0].html)).toContain('Hi Ann,');
    expect(String(sendEmail.mock.calls[0]![0].html)).toContain('Review receipts');
  });
  it('a different cardholder gets their own email, so nobody sees another holder’s receipts', async () => {
    const sendEmail = ok();
    const r = await deliverReminders([mk('e1', 'u1', ['u1', 'u2']), mk('e2', 'u4', ['u4', 'u2'])], people, { senders: { sendEmail } });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail.mock.calls.map((c) => [c[0].to, c[0].cc])).toEqual([['maria@x.test', 'dana@x.test'], ['ray@x.test', 'dana@x.test']]);
    expect(r.emails).toBe(2);
  });
  it('a lone recipient is a plain address, and the sender is not copied on a message to themselves', async () => {
    const sendEmail = ok();
    await deliverReminders([mk('e1', 'u1', ['u1'])], people, { senderEmail: 'MARIA@x.test', senders: { sendEmail } });
    expect(sendEmail.mock.calls[0]![0].to).toBe('maria@x.test');
    expect(sendEmail.mock.calls[0]![0]).not.toHaveProperty('cc');
    const again = ok();
    await deliverReminders([mk('e1', 'u1', ['u1', 'u2'])], people, { senderEmail: 'maria@x.test', senders: { sendEmail: again } });
    expect(again.mock.calls[0]![0].cc).toBe('dana@x.test'); // only the manager: the sender is already the To
  });
  it('copies nobody extra when there is no sender (the automatic job) or the sender has no address', async () => {
    const sendEmail = ok();
    const items = [mk('e1', 'u1', ['u1', 'u2'])];
    const a = await deliverReminders(items, people, { senders: { sendEmail } });
    await deliverReminders(items, people, { senderEmail: '  ', senders: { sendEmail } });
    for (const call of sendEmail.mock.calls) expect(call[0].cc).toBe('dana@x.test');
    expect(a.copied).toBe(false);
  });
  it('skips a person with no email address, and says so only if nothing else reached them', async () => {
    const noAddress = staffIndex([...people.list.map((p) => (p._id === 'u2' ? { ...p, email: '' } : p))]);
    const sendEmail = ok();
    const r = await deliverReminders([mk('e1', 'u1', ['u1', 'u2'])], noAddress, { senders: { sendEmail } });
    expect(sendEmail.mock.calls[0]![0].to).toBe('maria@x.test');
    expect(sendEmail.mock.calls[0]![0]).not.toHaveProperty('cc');
    expect(r.failed).toEqual([]);
  });
  it('when the shared email is refused, tries each person on their own, copying the sender on the first that goes through', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    // The shared email (it has a list in Cc) is refused; the single ones go through except Dana's.
    const sendEmail = vi.fn(async (o: Record<string, unknown>) => ({ success: Array.isArray(o.cc) ? false : o.to !== 'dana@x.test' }));
    const r = await deliverReminders([mk('e1', 'u1', ['u1', 'u2', 'u3'])], people, { senderEmail: 'karunakar@x.test', senders: { sendEmail } });
    expect(sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['maria@x.test', 'maria@x.test', 'dana@x.test', 'ann@x.test']);
    expect(sendEmail.mock.calls[1]![0]).toHaveProperty('cc', 'karunakar@x.test');
    expect(sendEmail.mock.calls[3]![0]).not.toHaveProperty('cc');
    expect(r).toMatchObject({ emails: 2, copied: true, failed: ['u2'] });
    quiet.mockRestore();
  });
  it('the email has no logo row and no headline (the subject says it), but the statement notice layout keeps them', async () => {
    const sendEmail = ok();
    await deliverReminders([mk('e1', 'u1', ['u1', 'u2'])], people, { senderName: 'Karunakar', senders: { sendEmail } });
    const html = String(sendEmail.mock.calls[0]![0].html);
    expect(html).not.toContain('EASY SURFACES');
    expect(html).not.toContain('<h2');
    expect(html).toContain('Hi Maria,');
    expect(html).toContain('Karunakar sent you a reminder.');
    expect(html).toContain('You have <strong style="font-weight:700;color:#0f172a">CC Receipt</strong> still pending from 11-20-2026.');
    const { reminderEmailHtml } = await import('./receiptReminders.ts');
    const words = { subject: '', headline: 'Head', intro: 'i', lines: [], rows: [], total: '', message: '', button: 'Open' };
    expect(reminderEmailHtml(words, '')).toContain('EASY SURFACES');
    expect(reminderEmailHtml(words, '')).toContain('Head</h2>');
  });
  it('a push still goes to each person on their own', async () => {
    const sendPush = vi.fn(async () => ({ sent: 1, failed: 0 }));
    const sendEmail = ok();
    const r = await deliverReminders([mk('e1', 'u1', ['u1', 'u2'], ['u1', 'u2'])], people, { senders: { sendEmail, sendPush } });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendPush).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ emails: 1, pushes: 2, failed: [] });
  });
});

describe('reminderEmailHtml: the button survives a forward', () => {
  it('is a table cell with the gold background, not a padded link (Outlook drops a link’s padding and size on forward)', async () => {
    const { reminderEmailHtml } = await import('./receiptReminders.ts');
    const html = reminderEmailHtml({ subject: '', headline: 'h', intro: 'i', lines: [], rows: [], total: '', message: '', button: 'Open Credit Card Receipts' }, 'https://x.test/sales?tab=card_receipts');
    expect(html).toMatch(/<td[^>]*bgcolor="#c9a227"[^>]*padding:13px 22px[^>]*><a href="https:\/\/x\.test\/sales\?tab=card_receipts"/);
    expect(html).not.toMatch(/<a [^>]*(display:inline-block|padding)/);
    expect(reminderEmailHtml({ subject: '', headline: 'h', intro: 'i', lines: [], rows: [], total: '', message: '', button: 'Open' }, '')).not.toContain('bgcolor="#c9a227" style="background-color');
  });
});
