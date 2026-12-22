import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Record<string, Date[]> = { points: [], asks: [], views: [], emails: [] };
let pointsGone = 3; let emailsFail = false; let pointsFail = false;
vi.mock('../db/locationPoints/index.ts', () => ({ deleteOlderThan: async (d: Date) => { if (pointsFail) throw new Error('db'); calls.points!.push(d); return pointsGone; } }));
vi.mock('../db/locationPoints/requests.ts', () => ({ deleteRequestsOlderThan: async (d: Date) => { calls.asks!.push(d); return 0; } }));
vi.mock('../db/locationPoints/live.ts', () => ({ deleteViewLogOlderThan: async (d: Date) => { calls.views!.push(d); return 0; } }));
vi.mock('../db/emailLog/index.ts', () => ({ deleteOlderThan: async (d: Date) => { if (emailsFail) throw new Error('email db'); calls.emails!.push(d); return 5; } }));

const { runLocationRetention, startLocationRetention } = await import('./locationRetention.ts');
const NOW = new Date('2026-12-21T12:00:00Z');
const day = 24 * 60 * 60 * 1000;

beforeEach(() => {
  for (const k of Object.keys(calls)) calls[k]!.length = 0;
  pointsGone = 3; emailsFail = false; pointsFail = false;
  vi.restoreAllMocks(); vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('retention job', () => {
  it('keeps points 90 days, the access log and the Email log a year', async () => {
    expect(await runLocationRetention(NOW)).toBe(3);
    expect(NOW.getTime() - calls.points![0]!.getTime()).toBe(90 * day);
    expect(NOW.getTime() - calls.views![0]!.getTime()).toBe(365 * day);
    expect(NOW.getTime() - calls.emails![0]!.getTime()).toBe(365 * day);
  });
  it('is not turned into a failure by the Email log', async () => {
    emailsFail = true;
    expect(await runLocationRetention(NOW)).toBe(3);
    expect(console.error).toHaveBeenCalledWith('Email log retention failed:', expect.any(Error));
  });
  it('answers 0 and tries again next time when the location clean-up fails', async () => {
    pointsFail = true;
    expect(await runLocationRetention(NOW)).toBe(0);
    expect(calls.emails).toEqual([]);
  });
  it('is quiet when nothing was old enough', async () => {
    pointsGone = 0;
    expect(await runLocationRetention(NOW)).toBe(0);
    expect(console.log).not.toHaveBeenCalled();
  });

  it('starts a minute after boot and then every six hours', async () => {
    vi.useFakeTimers();
    try {
      startLocationRetention();
      expect(calls.emails).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(60 * 1000);
      expect(calls.emails).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      expect(calls.emails).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });
});
