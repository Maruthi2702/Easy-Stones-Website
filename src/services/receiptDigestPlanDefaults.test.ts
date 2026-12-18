// planDigests' own reading of time off (the default reader), and what it does with no open receipts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { timeOffDays, pgListOpen, findUsers } = vi.hoisted(() => ({ timeOffDays: vi.fn(), pgListOpen: vi.fn(), findUsers: vi.fn() }));
vi.mock('../db/visitCadence/index.ts', () => ({ timeOffDays }));
vi.mock('../db/cardReceipts/reminders.ts', () => ({ pgListOpen }));
vi.mock('../db/staff/users.postgres.ts', () => ({ findUsers }));

import { planDigests } from './receiptDigestPlan.ts';

// planDigests reads each role's switches from the roles table too (who approves what is switches, not role names).
const db = { select: () => ({ from: async () => [] }) } as never;
const staff = [
  { _id: 'u1', displayName: 'Mia', email: 'm@x.test', role: 'sales_rep', isActive: true, location: 'Seattle' },
  { _id: 'u2', displayName: 'Old', email: 'o@x.test', role: 'sales_rep', isActive: false, location: 'Seattle' }
];
const now = new Date('2026-12-09T17:00:00Z');

beforeEach(() => { timeOffDays.mockReset(); pgListOpen.mockReset(); findUsers.mockReset(); });

describe('planDigests', () => {
  it('reads the staff and the open receipts itself, and answers nothing when none are open', async () => {
    findUsers.mockResolvedValue(staff);
    pgListOpen.mockResolvedValue([]);
    expect(await planDigests(db, { now })).toEqual({ digests: [], held: [], stamps: [] });
    expect(findUsers).toHaveBeenCalled();
    expect(timeOffDays).not.toHaveBeenCalled();
  });

  it('asks the database who is on leave that day, only for active people, and keeps those whose day matches', async () => {
    pgListOpen.mockResolvedValue([{ id: 'e1', userId: 'u1', status: 'missing', merchant: 'Shell', cents: 1000, date: '2026-12-01', location: 'Seattle', createdAt: '2026-12-01T10:00:00Z' }]);
    timeOffDays.mockImplementation(async (ids: string[], range: { start: string; end: string }) => new Map([
      ['u1', new Set([range.start])],
      ['zz', new Set(['1999-01-01'])]
    ]));
    const r = await planDigests(db, { now, staff: staff as never, enforceWindow: false });
    expect(timeOffDays).toHaveBeenCalledTimes(1);
    const [ids, range] = timeOffDays.mock.calls[0]!;
    expect(ids).toEqual(['u1']);
    expect(range.start).toBe(range.end);
    // u1 is on leave, so nothing is owed to them; the same receipt with nobody on leave does owe them a digest.
    expect(r.digests.map((d) => d.personId)).not.toContain('u1');
    const noLeave = await planDigests(db, { now, staff: staff as never, enforceWindow: false, timeOff: async () => new Set<string>() });
    expect(noLeave.digests.map((d) => d.personId)).toContain('u1');
  });

  it('uses a time-off reader passed in instead of the database', async () => {
    pgListOpen.mockResolvedValue([{ id: 'e1', userId: 'u1', status: 'missing', merchant: 'Shell', cents: 1000, date: '2026-12-01', location: 'Seattle', createdAt: '2026-12-01T10:00:00Z' }]);
    const timeOff = vi.fn(async () => new Set<string>());
    await planDigests(db, { now, staff: staff as never, enforceWindow: false, timeOff });
    expect(timeOff).toHaveBeenCalled();
    expect(timeOffDays).not.toHaveBeenCalled();
  });
});
