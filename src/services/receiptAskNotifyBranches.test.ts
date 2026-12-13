import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ push: vi.fn(async () => undefined), mail: vi.fn(async () => undefined), user: vi.fn() }));
vi.mock('./apns.ts', () => ({ sendPushToUsers: h.push }));
vi.mock('./emailService.ts', () => ({ sendEmail: h.mail }));
vi.mock('../db/staff/index.ts', () => ({ userById: h.user }));

import { notifyAsked, notifyAnswered } from './receiptAskNotify.ts';

const expense = { holderName: 'Dan Ortiz', merchant: 'Shell', cents: 24000, date: '2026-11-20' };
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('ask notices with the real senders and the staff read', () => {
  it('asked: defaults to Accounting, links nowhere without a base, and mails the person the staff read finds', async () => {
    h.user.mockResolvedValue({ email: ' maria@x.test ', isActive: true });
    await notifyAsked(expense, { to: 'u1' });
    expect(h.push).toHaveBeenCalledOnce();
    const mail = h.mail.mock.calls[0] as unknown as [{ to: string; html: string }];
    expect(mail[0].to).toBe('maria@x.test');
    expect(mail[0].html).toContain('Accounting asked about');
    expect(mail[0].html).toContain('in the app to reply');
  });
  it('a base with trailing slashes links to the receipts page', async () => {
    h.user.mockResolvedValue({ email: 'a@x.test' });
    await notifyAsked(expense, { to: 'u1', byName: 'Ann' }, { base: 'https://app.test//' });
    expect((h.mail.mock.calls[0] as unknown as [{ html: string }])[0].html).toContain('href="https://app.test/sales?tab=card_receipts"');
  });
  it('nobody found, a deactivated person, and no email send nothing by mail', async () => {
    h.user.mockResolvedValueOnce(null);
    await notifyAsked(expense, { to: 'u1' });
    h.user.mockResolvedValueOnce({ email: 'a@x.test', isActive: false });
    await notifyAsked(expense, { to: 'u1' });
    h.user.mockResolvedValueOnce({ email: undefined });
    await notifyAsked(expense, { to: 'u1' });
    expect(h.mail).not.toHaveBeenCalled();
  });
  it('failures that carry no message are still logged, and never thrown', async () => {
    h.push.mockRejectedValueOnce('apple');
    h.user.mockResolvedValue({ email: 'a@x.test' });
    h.mail.mockRejectedValueOnce('smtp');
    await expect(notifyAsked(expense, { to: 'u1', question: 'q' })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('Push (receipt asked):', 'apple');
    expect(console.error).toHaveBeenCalledWith('Email (receipt asked):', 'smtp');
  });
  it('answered without a name or an answer, declined or not, says "They" and an empty quote', async () => {
    h.user.mockResolvedValue({ email: 'a@x.test' });
    await notifyAnswered(expense, { by: 'u2' });
    await notifyAnswered(expense, { by: 'u2', declined: true });
    const html = h.mail.mock.calls.map(c => (c as unknown as [{ html: string }])[0].html);
    expect(html[0]).toContain('They answered your question');
    expect(html[1]).toContain('They did not approve');
  });
});
