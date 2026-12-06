import { describe, expect, it, vi } from 'vitest';
import { pendingCount, settlePending, track } from './pendingWork.ts';

const later = (ms: number, value = 'x') => new Promise<string>((r) => setTimeout(() => r(value), ms));

describe('background work a Lambda must not leave behind', () => {
  it('hands back the very promise, so an awaited call is unchanged', async () => {
    const p = later(1, 'v');
    expect(track(p)).toBe(p);
    expect(await p).toBe('v');
  });
  it('waits for what is running, including what that work starts', async () => {
    let finished = 0;
    track(later(20).then(() => { finished++; track(later(20).then(() => { finished++; })); }));
    const r = await settlePending(1000);
    expect(finished).toBe(2); expect(r.timedOut).toBe(false); expect(pendingCount()).toBe(0);
  });
  it('treats work that fails as finished, and never rejects', async () => {
    const quiet = track(Promise.reject(new Error('mail down')));
    quiet.catch(() => {});
    await expect(settlePending(1000)).resolves.toMatchObject({ timedOut: false });
    expect(pendingCount()).toBe(0);
  });
  it('gives up at the limit and says so', async () => {
    const warn = vi.fn();
    const slow = track(later(300));
    const r = await settlePending(30, { warn });
    expect(r.timedOut).toBe(true); expect(warn).toHaveBeenCalledOnce();
    await slow;
  });
  it('answers at once when nothing is running', async () => {
    expect(await settlePending(50)).toEqual({ waited: 0, timedOut: false });
  });
});
