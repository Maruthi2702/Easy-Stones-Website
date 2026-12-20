import { describe, it, expect, vi, beforeEach } from 'vitest';

// The morning "follow-ups due" push is claimed in the database before it is sent, so a second run, a second server (Render and
// AWS together) or a Lambda cold start never sends it twice. `claimReminder` is the real function's contract, played by a Set here
// (its own test, src/db/visitCadence, runs it against Postgres).
const stamps = new Set<string>();
const sent: { ids: string[]; body: string }[] = [];
let people: Record<string, unknown>[] = [];
let dueByUser: Record<string, number> = {};

vi.mock('../db/pushDevices/index.ts', () => ({ usersWithDevices: async () => people.map((p) => String(p._id)) }));
vi.mock('../db/staff/index.ts', () => ({ findUsers: async () => people }));
vi.mock('../db/followUpDue/index.ts', () => ({ dueOnDay: async (id: string) => dueByUser[id] ?? 0 }));
vi.mock('../db/visitCadence/index.ts', () => ({
  claimReminder: async (id: string, kind: string, day: string) => {
    const key = `${id}:${kind}:${day}`;
    if (stamps.has(key)) return false;
    stamps.add(key);
    return true;
  }
}));
vi.mock('../services/apns.ts', () => ({ sendPushToUsers: async (ids: string[], m: { body: string }) => { sent.push({ ids, body: m.body }); } }));

const { runFollowUpPush } = await import('./followUpPush.ts');

const SEATTLE_8_10_AM = new Date('2026-12-14T16:10:00Z'); // Monday, 8:10 AM Pacific
const SEATTLE_8_40_AM = new Date('2026-12-14T16:40:00Z');
const SEATTLE_9_05_AM = new Date('2026-12-14T17:05:00Z');
const NEXT_MORNING = new Date('2026-12-15T16:10:00Z');

beforeEach(() => {
  stamps.clear();
  sent.length = 0;
  people = [{ _id: 'maria', location: 'Seattle', isActive: true }, { _id: 'daniel', location: 'Seattle', isActive: true }];
  dueByUser = { maria: 3, daniel: 0 };
});

describe('follow-up push', () => {
  it('pushes the person who has follow-ups due, once, in the 8 o\'clock hour', async () => {
    expect(await runFollowUpPush(SEATTLE_8_10_AM)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].ids).toEqual(['maria']);
  });

  it('never sends it twice, however many times the hour is checked (a Lambda cold start, a second server)', async () => {
    await runFollowUpPush(SEATTLE_8_10_AM);
    expect(await runFollowUpPush(SEATTLE_8_10_AM)).toBe(0);
    expect(await runFollowUpPush(SEATTLE_8_40_AM)).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('claims before it sends, so a push that fails after the claim is lost rather than repeated', async () => {
    await runFollowUpPush(SEATTLE_8_10_AM);
    expect(stamps.has('maria:follow_up:2026-12-14')).toBe(true);
  });

  it('looks at a person once a day even when nothing was due (follow-ups added later that hour are not pushed)', async () => {
    await runFollowUpPush(SEATTLE_8_10_AM);
    expect(stamps.has('daniel:follow_up:2026-12-14')).toBe(true);
    dueByUser.daniel = 2;
    expect(await runFollowUpPush(SEATTLE_8_40_AM)).toBe(0);
    expect(sent.map((s) => s.ids[0])).toEqual(['maria']);
  });

  it('pushes again the next morning', async () => {
    await runFollowUpPush(SEATTLE_8_10_AM);
    expect(await runFollowUpPush(NEXT_MORNING)).toBe(1);
    expect(sent).toHaveLength(2);
  });

  it('does nothing, and claims nothing, outside the 8 o\'clock hour', async () => {
    expect(await runFollowUpPush(SEATTLE_9_05_AM)).toBe(0);
    expect(stamps.size).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('skips a deactivated person', async () => {
    people = [{ _id: 'maria', location: 'Seattle', isActive: false }];
    expect(await runFollowUpPush(SEATTLE_8_10_AM)).toBe(0);
    expect(stamps.size).toBe(0);
  });

  it('does nothing when nobody has the app', async () => {
    people = [];
    expect(await runFollowUpPush(SEATTLE_8_10_AM)).toBe(0);
  });
});
