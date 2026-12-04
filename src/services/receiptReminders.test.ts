// A reminder push counts as delivered only when a phone accepted it (review of 2026-11-30): the sender never throws, it answers
// { sent, failed }, and "handed over" used to be counted as "reached".
import { describe, it, expect, vi } from 'vitest';
import { deliverReminders } from './receiptReminders.ts';
import { staffIndex, type RecipientBatch } from '../utils/receiptReminders.ts';

const staff = staffIndex([{ _id: 'u1', displayName: 'Maria Lopez', email: '', role: 'sales_rep', isActive: true }]);
const item = { expense: { id: 'e1', userId: 'u1', status: 'missing', merchant: 'Shell', cents: 4200, date: '2026-11-20' }, stage: 'day2' as const, email: [], push: ['u1'] };
const batches: RecipientBatch[] = [{ userId: 'u1', email: [], push: [item] }];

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

describe('deliverReminders: the sender is copied', () => {
  const staffWithEmail = staffIndex([{ _id: 'u1', displayName: 'Maria Lopez', email: 'maria@x.test', role: 'sales_rep', isActive: true }]);
  const emailBatch: RecipientBatch[] = [{ userId: 'u1', email: [item], push: [] }];
  it('copies the sender on each email, unless the sender is the recipient', async () => {
    const sendEmail = vi.fn(async (_o: Record<string, unknown>) => ({ success: true }));
    await deliverReminders(emailBatch, staffWithEmail, { senderEmail: 'ann@x.test', senders: { sendEmail } });
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: 'maria@x.test', cc: 'ann@x.test' });
    sendEmail.mockClear();
    await deliverReminders(emailBatch, staffWithEmail, { senderEmail: 'MARIA@x.test', senders: { sendEmail } });
    expect(sendEmail.mock.calls[0]![0]).not.toHaveProperty('cc');
  });
  it('sends no copy when there is no sender (the automatic job) or the sender has no address', async () => {
    const sendEmail = vi.fn(async (_o: Record<string, unknown>) => ({ success: true }));
    await deliverReminders(emailBatch, staffWithEmail, { senders: { sendEmail } });
    await deliverReminders(emailBatch, staffWithEmail, { senderEmail: '  ', senders: { sendEmail } });
    for (const call of sendEmail.mock.calls) expect(call[0]).not.toHaveProperty('cc');
  });
});
