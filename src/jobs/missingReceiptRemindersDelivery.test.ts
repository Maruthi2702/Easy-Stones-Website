import { expect, it } from 'vitest';
import { runMissingReceiptReminders } from '../jobs/missingReceiptReminders.ts';
import type { ReminderJobDeps } from '../jobs/missingReceiptReminders.ts';
import type { ReminderExpense } from '../utils/receiptReminders.ts';

it('a failed day-3 reminder must remain due when every delivery channel fails', async () => {
  const holder = '000000000000000000000001';
  const created = new Date('2026-11-20T18:00:00Z');
  const expense: ReminderExpense = { _id: '000000000000000000000064', userId: holder, holderName: 'Holder', merchant: 'Shop', cents: 1000, date: '2026-11-20', status: 'missing', location: 'Seattle', createdAt: created, reminders: {} };
  const deps: ReminderJobDeps = {
    ready: () => true,
    listMissing: async () => [expense],
    findStaff: async () => [{ _id: holder, displayName: 'Holder', role: 'sales_rep', location: 'Seattle', email: 'holder@example.test' }],
    markReminded: async (_id, patch, _entry, guard) => {
      const reminders = expense.reminders as Record<string, string>;
      if (guard?.equals != null) { if (reminders[guard.key] !== guard.equals) return false; }
      else if (guard && (guard.value == null ? reminders[guard.key] != null : reminders[guard.key] === guard.value)) return false;
      Object.assign(reminders, patch);
      return true;
    },
    senders: {
      sendEmail: async () => ({ success: false, error: 'Injected provider outage' }),
      sendPush: async () => ({ sent: 0, failed: 1, configured: true })
    }
  };
  const first = await runMissingReceiptReminders(new Date(created.getTime() + 72 * 3600_000), deps);
  expect(first).toMatchObject({ emails: 0, pushes: 0 });
  const retry = await runMissingReceiptReminders(new Date(created.getTime() + 73 * 3600_000), deps);
  expect(retry.due, 'Both reminder stamps currently stay set after total delivery failure, so no future hourly run retries').toBe(1);
});

it('one person reached keeps the day-3 reminder stamped (it is not sent twice to them)', async () => {
  const holder = '000000000000000000000001';
  const created = new Date('2026-11-20T18:00:00Z');
  const expense: ReminderExpense = { _id: '000000000000000000000064', userId: holder, holderName: 'Holder', merchant: 'Shop', cents: 1000, date: '2026-11-20', status: 'missing', location: 'Seattle', createdAt: created, reminders: {} };
  const deps: ReminderJobDeps = {
    ready: () => true,
    listMissing: async () => [expense],
    findStaff: async () => [{ _id: holder, displayName: 'Holder', role: 'sales_rep', location: 'Seattle', email: 'holder@example.test' }],
    markReminded: async (_id, patch, _entry, guard) => {
      const reminders = expense.reminders as Record<string, string>;
      if (guard?.equals != null) { if (reminders[guard.key] !== guard.equals) return false; }
      else if (guard && (guard.value == null ? reminders[guard.key] != null : reminders[guard.key] === guard.value)) return false;
      Object.assign(reminders, patch);
      return true;
    },
    senders: { sendEmail: async () => ({ success: true }), sendPush: async () => ({ sent: 0, failed: 1, configured: true }) }
  };
  const first = await runMissingReceiptReminders(new Date(created.getTime() + 72 * 3600_000), deps);
  expect(first).toMatchObject({ emails: 1, reminded: 1, day3: 1 });
  const later = await runMissingReceiptReminders(new Date(created.getTime() + 73 * 3600_000), deps);
  expect(later.due).toBe(0);
});
