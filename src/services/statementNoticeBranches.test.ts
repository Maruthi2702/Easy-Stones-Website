import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  on: vi.fn(async () => true),
  findUsers: vi.fn(),
  sendEmail: vi.fn(async () => ({ success: true })),
  sendPush: vi.fn(async () => undefined),
  phones: vi.fn(async () => null as Set<string> | null)
}));
vi.mock('../jobs/missingReceiptReminders.ts', () => ({ automaticRemindersOn: h.on }));
vi.mock('../db/staff/index.ts', () => ({ findUsers: h.findUsers }));
vi.mock('./emailService.ts', () => ({ sendEmail: h.sendEmail }));
vi.mock('./apns.ts', () => ({ sendPushToUsers: h.sendPush }));
vi.mock('./receiptReminders.ts', async (orig) => ({ ...(await orig<typeof import('./receiptReminders.ts')>()), phoneSetOf: h.phones, siteBase: () => 'https://app.test' }));

import { notifyNewMissingReceipts } from './statementNotice.ts';

const MARU = 'a'.repeat(24), ANN = 'b'.repeat(24), STRANGER = 'd'.repeat(24);
const charge = (userId: string) => ({ userId, date: '2026-11-20', merchant: 'SHELL', cents: 1000 });
const staff = [{ _id: MARU, email: ' maru@example.com ', isActive: true }, { _id: ANN, isActive: true }, { displayName: 'No id' }];

beforeEach(() => {
  vi.clearAllMocks();
  h.on.mockResolvedValue(true);
  h.findUsers.mockResolvedValue(staff);
  h.phones.mockResolvedValue(null);
  h.sendEmail.mockResolvedValue({ success: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('statement notice with its own readers', () => {
  it('uses the shared switch, staff list and senders when none are passed, and links to the receipts page', async () => {
    const out = await notifyNewMissingReceipts([charge(MARU), charge(ANN), charge(STRANGER)]);
    expect(out).toMatchObject({ emails: 1, pushes: 2, people: 2 });
    const mail = h.sendEmail.mock.calls[0] as unknown as [{ to: string; html: string }];
    expect(mail[0].to).toBe('maru@example.com');
    expect(mail[0].html).toContain('https://app.test');
  });
  it('a mail the sender refuses is not counted, but the push still goes', async () => {
    h.sendEmail.mockResolvedValue({ success: false, error: 'bounced' } as never);
    const out = await notifyNewMissingReceipts([charge(MARU)]);
    expect(out).toMatchObject({ emails: 0, pushes: 1, people: 1 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('bounced'));
  });
  it('a refusal with no reason still logs', async () => {
    h.sendEmail.mockResolvedValue({ success: false } as never);
    await notifyNewMissingReceipts([charge(MARU)]);
    expect(console.error).toHaveBeenCalled();
  });
  it('someone with no phone gets the mail only, and a holder nobody reached is not counted', async () => {
    h.phones.mockResolvedValue(new Set());
    h.sendEmail.mockResolvedValue({ success: false } as never);
    const out = await notifyNewMissingReceipts([charge(MARU), charge(ANN)]);
    expect(out).toMatchObject({ emails: 0, pushes: 0, people: 0 });
    expect(h.sendPush).not.toHaveBeenCalled();
  });
  it('a failing staff read is logged and answers what it had', async () => {
    h.findUsers.mockRejectedValue(new Error('db down'));
    expect(await notifyNewMissingReceipts([charge(MARU)])).toMatchObject({ emails: 0, pushes: 0 });
    expect(console.error).toHaveBeenCalledWith('Statement notice failed:', 'db down');
  });
  it('an error with no message is logged as itself', async () => {
    h.findUsers.mockRejectedValue('plain');
    await notifyNewMissingReceipts([charge(MARU)]);
    expect(console.error).toHaveBeenCalledWith('Statement notice failed:', 'plain');
  });
  it('a mail and a push that throw with no message are logged as themselves', async () => {
    h.sendEmail.mockRejectedValue('mail-x');
    h.sendPush.mockRejectedValue('push-x');
    const out = await notifyNewMissingReceipts([charge(MARU)]);
    expect(out).toMatchObject({ emails: 0, pushes: 0, people: 0 });
    expect(console.error).toHaveBeenCalledWith('⚠️ Statement notice email threw:', 'mail-x');
    expect(console.error).toHaveBeenCalledWith('⚠️ Statement notice push threw:', 'push-x');
  });
});
