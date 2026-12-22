import { describe, expect, it, vi } from 'vitest';
import { REMINDERS_ENV, runWeeklyReportReminders } from './weeklyReportReminders.ts';
import { WEEKLY_REPORT } from '../utils/weeklyReport.ts';
import { hex } from '../utils/weeklyReportFixtures.ts';
import type { Report } from '../db/weeklyReports/index.ts';

const W = WEEKLY_REPORT.WRITE;
const person = (n: number, username: string, extra: Record<string, unknown> = {}) => ({ _id: hex(n), username, displayName: username, email: `${username}@example.com`, location: 'Seattle', assignedLocations: ['Seattle'], isActive: true, permissions: [W], ...extra });
const BOSS = hex(10);
const STAFF = [person(1, 'jane', { reportsToId: BOSS }), person(2, 'sam', { reportsToId: BOSS }), person(3, 'off', { reportsToId: BOSS }),
  person(10, 'sree', { permissions: [WEEKLY_REPORT.TEAM] }), person(4, 'gone', { isActive: false, reportsToId: BOSS }), person(5, 'nowrite', { permissions: [] })];

const SATURDAY_9AM = new Date('2026-12-19T17:00:00.000Z'); // 9:00 AM Seattle
const MONDAY_9AM = new Date('2026-12-21T17:00:00.000Z');
const sentReport = (userId: string, over: Partial<Report> = {}) => ({ userId, status: 'sent', sentLate: false, readAt: null, recipients: {}, ...over }) as unknown as Report;

function setup({ reports = [] as Report[], off = new Map<string, Set<string>>(), mailOk = true, pushFails = false } = {}) {
  const claims = new Set<string>();
  const data = {
    reportFor: vi.fn(async (userId: string) => reports.find((r) => r.userId === userId) ?? null),
    reportsForWeek: vi.fn(async (_w: string, ids: readonly string[] | '*') => reports.filter((r) => ids === '*' || ids.includes(r.userId))),
    claimReminder: vi.fn(async (u: string, w: string, k: string) => { const key = `${u}|${w}|${k}`; if (claims.has(key)) return false; claims.add(key); return true; }),
    releaseReminder: vi.fn(async (u: string, w: string, k: string) => { claims.delete(`${u}|${w}|${k}`); })
  };
  const push = vi.fn(async () => { if (pushFails) throw new Error('apns'); return { sent: 1, failed: 0, removed: 0, configured: true }; });
  const mail = vi.fn(async () => ({ success: mailOk, error: mailOk ? null : 'down', via: 'ses' as const }));
  const deps = { data, staff: async () => STAFF, timeOff: async () => off, push: push as never, mail: mail as never, enabled: () => true };
  return { data, push, mail, deps };
}

describe('the Weekly Report reminders', () => {
  it('do nothing unless they are switched on', async () => {
    const { push, mail, deps } = setup();
    expect(await runWeeklyReportReminders(SATURDAY_9AM, { ...deps, enabled: () => false })).toBe('off');
    expect(push).not.toHaveBeenCalled(); expect(mail).not.toHaveBeenCalled();
    const before = process.env[REMINDERS_ENV];
    delete process.env[REMINDERS_ENV];
    expect(await runWeeklyReportReminders(SATURDAY_9AM, { ...deps, enabled: undefined })).toBe('off');
    process.env[REMINDERS_ENV] = 'on';
    expect(await runWeeklyReportReminders(SATURDAY_9AM, { ...deps, enabled: undefined })).toMatch(/^pushed/);
    if (before === undefined) delete process.env[REMINDERS_ENV]; else process.env[REMINDERS_ENV] = before;
  });

  describe('Saturday 9 AM', () => {
    it('pushes everyone active who writes and hasn’t sent, once', async () => {
      const { push, deps } = setup({ reports: [sentReport(hex(2))] });
      expect(await runWeeklyReportReminders(SATURDAY_9AM, deps)).toBe('pushed 2, emailed 0');
      expect(push.mock.calls.map((c) => (c as unknown as [string[]])[0][0]).sort()).toEqual([hex(1), hex(3)]); // not Sam (sent), not the deactivated, not the one with no Write
      expect((push.mock.calls[0] as unknown as [string[], { title: string; path: string }])[1]).toMatchObject({ title: 'Weekly Report', path: '/sales?tab=weekly_report' });
      expect(await runWeeklyReportReminders(new Date(SATURDAY_9AM.getTime() + 3600_000), deps)).toBe('pushed 0, emailed 0'); // a later run the same day
    });
    it('leaves out someone on leave all week', async () => {
      const off = new Map([[hex(3), new Set(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])]]);
      const { push, deps } = setup({ off });
      await runWeeklyReportReminders(SATURDAY_9AM, deps);
      expect(push.mock.calls.map((c) => (c as unknown as [string[]])[0][0])).not.toContain(hex(3));
    });
    it('waits for 9 AM on their own clock, and not on other days', async () => {
      const { push, deps } = setup();
      await runWeeklyReportReminders(new Date('2026-12-19T15:59:00.000Z'), deps); // 7:59 AM
      await runWeeklyReportReminders(new Date('2026-12-18T17:00:00.000Z'), deps); // Friday
      await runWeeklyReportReminders(new Date('2026-12-20T05:30:00.000Z'), deps); // 9:30 PM Saturday: past the window
      expect(push).not.toHaveBeenCalled();
    });
    it('gives the claim back when the push fails, so the next run tries again', async () => {
      const { push, data, deps } = setup({ pushFails: true });
      expect(await runWeeklyReportReminders(SATURDAY_9AM, deps)).toBe('pushed 0, emailed 0');
      expect(data.releaseReminder).toHaveBeenCalledTimes(3);
      push.mockResolvedValue({ sent: 1, failed: 0, removed: 0, configured: true } as never);
      expect(await runWeeklyReportReminders(SATURDAY_9AM, deps)).toBe('pushed 3, emailed 0');
    });
  });

  describe('Monday 9 AM', () => {
    it('emails each manager one summary of last week, with who sent, who was late and who hasn’t', async () => {
      const reports = [sentReport(hex(1), { readAt: new Date(), recipients: { to: { id: BOSS, name: 'Sree', email: 'sree@example.com' } } }), sentReport(hex(2), { sentLate: true })];
      const off = new Map([[hex(3), new Set(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])]]);
      const { mail, deps } = setup({ reports, off });
      expect(await runWeeklyReportReminders(MONDAY_9AM, deps)).toBe('pushed 0, emailed 1');
      const sent = mail.mock.calls[0] as unknown as [{ to: string; subject: string; html: string; kind: string }];
      expect(sent[0]).toMatchObject({ to: 'sree@example.com', subject: 'Weekly Reports: Dec 13 – 19, 2026', kind: 'weekly_report' });
      expect(sent[0].html).toMatch(/jane[\s\S]*Sent &middot; read/);
      expect(sent[0].html).toMatch(/sam[\s\S]*Sent late/);
      expect(sent[0].html).not.toContain('off<'); // on leave: left out
      expect(await runWeeklyReportReminders(new Date(MONDAY_9AM.getTime() + 3600_000), deps)).toBe('pushed 0, emailed 0'); // claimed
    });
    it('says "Not sent" for someone who never sent, and skips a manager with no email or a team all on leave', async () => {
      const { mail, deps } = setup();
      await runWeeklyReportReminders(MONDAY_9AM, deps);
      expect((mail.mock.calls[0] as unknown as [{ html: string }])[0].html).toContain('Not sent');
      const noEmail = { ...deps, staff: async () => STAFF.map((p) => (p._id === BOSS ? { ...p, email: '' } : p)) };
      const again = setup();
      expect(await runWeeklyReportReminders(MONDAY_9AM, { ...again.deps, staff: noEmail.staff })).toBe('pushed 0, emailed 0');
      const allOff = new Map([hex(1), hex(2), hex(3)].map((id) => [id, new Set(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])]));
      const quiet = setup({ off: allOff });
      expect(await runWeeklyReportReminders(MONDAY_9AM, quiet.deps)).toBe('pushed 0, emailed 0');
    });
    it('gives the claim back when the email fails', async () => {
      const { data, deps } = setup({ mailOk: false });
      expect(await runWeeklyReportReminders(MONDAY_9AM, deps)).toBe('pushed 0, emailed 0');
      expect(data.releaseReminder).toHaveBeenCalledWith(BOSS, '2026-12-13', 'manager_monday');
    });
    it('does not send on a Sunday or Tuesday', async () => {
      const { mail, deps } = setup();
      await runWeeklyReportReminders(new Date('2026-12-20T17:00:00.000Z'), deps);
      await runWeeklyReportReminders(new Date('2026-12-22T17:00:00.000Z'), deps);
      expect(mail).not.toHaveBeenCalled();
    });
  });
});
