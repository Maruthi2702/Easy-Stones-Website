import { describe, expect, it, vi } from 'vitest';
import type { StatusAnswer } from '../collector/core';
import { look, type Known, type LookDeps, type Permission } from './consentLook';

const status = (over: Partial<{ tracked: boolean; consented: boolean; canSkipAlways: boolean }> = {}): StatusAnswer => ({
  kind: 'status',
  status: { tracked: true, consented: true, branch: 'Seattle', windowNow: true, windowStart: 7, windowEnd: 18, ...over }
});

const deps = (over: Partial<LookDeps> = {}): LookDeps => ({
  loadStatus: async () => status(),
  whoAmI: async () => 'u1',
  startCollecting: async () => ({ started: true, denied: false }),
  collectingOn: () => true,
  authorization: async () => 'always' as Permission,
  stale: () => false,
  mayAsk: () => true,
  ...over
});

const KNOWN: Known = { tracked: true, consented: true, canSkip: false };

describe('look', () => {
  it('on Always shows nothing', async () => {
    const r = await look(deps(), null);
    expect(r).toMatchObject({ kind: 'done', needsConsent: false, denied: false, notAlways: false, startError: '' });
  });

  it('on While Using asks for Always, and passes the skip switch through', async () => {
    const r = await look(deps({ authorization: async () => 'when-in-use', loadStatus: async () => status({ canSkipAlways: true }) }), null);
    expect(r).toMatchObject({ notAlways: true, canSkip: true });
  });

  it('a refused permission is denied, not "not Always"', async () => {
    const r = await look(deps({ authorization: async () => 'denied' }), null);
    expect(r).toMatchObject({ denied: true, notAlways: false });
  });

  it('a person who has not agreed gets the consent screen and no permission cards', async () => {
    const r = await look(deps({ loadStatus: async () => status({ consented: false }) }), null);
    expect(r).toMatchObject({ needsConsent: true, denied: false, notAlways: false });
  });

  describe('server unreachable (returning from Settings with no signal)', () => {
    it('still reads the phone and drops the card once Always is on', async () => {
      const authorization = vi.fn(async () => 'always' as Permission);
      const r = await look(deps({ loadStatus: async () => { throw new Error('status 503'); }, authorization }), KNOWN);
      expect(authorization).toHaveBeenCalled();
      expect(r).toMatchObject({ kind: 'done', notAlways: false, denied: false });
    });

    it('keeps the last answer for who may close the card', async () => {
      const r = await look(deps({ loadStatus: async () => { throw new Error('offline'); }, authorization: async () => 'when-in-use' }), { ...KNOWN, canSkip: true });
      expect(r).toMatchObject({ notAlways: true, canSkip: true });
    });

    it('with nothing ever heard from the server shows nothing', async () => {
      const authorization = vi.fn(async () => 'when-in-use' as Permission);
      const r = await look(deps({ loadStatus: async () => { throw new Error('offline'); }, authorization }), null);
      expect(r).toMatchObject({ kind: 'done', needsConsent: false, notAlways: false, denied: false });
      expect(authorization).not.toHaveBeenCalled();
    });
  });

  describe('sign-out while a look is in flight', () => {
    it('drops a status that arrives after the session ended', async () => {
      let over = false;
      const r = await look(deps({ stale: () => over, loadStatus: async () => { over = true; return status({ consented: false }); } }), null);
      expect(r).toEqual({ kind: 'stale' });
    });

    it('drops the result if the session ends while the phone is being asked', async () => {
      let over = false;
      const r = await look(deps({ stale: () => over, authorization: async () => { over = true; return 'when-in-use'; } }), null);
      expect(r).toEqual({ kind: 'stale' });
    });

    it('a signed-out answer clears everything and forgets the person', async () => {
      const r = await look(deps({ loadStatus: async () => ({ kind: 'signed-out' }) }), KNOWN);
      expect(r).toMatchObject({ kind: 'done', known: null, needsConsent: false, denied: false, notAlways: false });
    });
  });

  describe('the collector fails to start', () => {
    it('reports why and still checks the permission', async () => {
      const authorization = vi.fn(async () => 'when-in-use' as Permission);
      const r = await look(deps({ collectingOn: () => false, startCollecting: async () => { throw new Error('Secure storage is locked'); }, authorization }), null);
      expect(authorization).toHaveBeenCalled();
      expect(r).toMatchObject({ startError: 'Secure storage is locked', notAlways: true });
    });

    it('starts it when it is not running, and reports nothing', async () => {
      const startCollecting = vi.fn(async () => ({ started: true, denied: false }));
      const r = await look(deps({ collectingOn: () => false, startCollecting }), null);
      expect(startCollecting).toHaveBeenCalledWith('u1');
      expect(r).toMatchObject({ startError: '' });
    });

    it('does not try to start it for someone who has not agreed', async () => {
      const startCollecting = vi.fn();
      await look(deps({ collectingOn: () => false, startCollecting, loadStatus: async () => status({ consented: false }) }), null);
      expect(startCollecting).not.toHaveBeenCalled();
    });
  });

  describe('what iPhone has been told (Settings → Location)', () => {
    const off = (level: Permission, extra: Partial<LookDeps> = {}) => {
      const startCollecting = vi.fn(async () => ({ started: true, denied: false }));
      return { startCollecting, run: () => look(deps({ collectingOn: () => false, authorization: async () => level, startCollecting, ...extra }), null) };
    };

    it('Never / Don’t Allow: the card, and iPhone is not asked (it would answer at once)', async () => {
      const t = off('denied');
      expect(await t.run()).toMatchObject({ denied: true, notAlways: false, startError: '' });
      expect(t.startCollecting).not.toHaveBeenCalled();
    });

    it('Ask Next Time: asks once when the app comes to the front, and shows the card either way', async () => {
      const t = off('unknown');
      expect(await t.run()).toMatchObject({ notAlways: true, denied: false });
      expect(t.startCollecting).toHaveBeenCalledTimes(1);
    });

    it('Ask Next Time: a later look in the same stay does not raise the prompt again', async () => {
      const t = off('unknown', { mayAsk: () => false });
      expect(await t.run()).toMatchObject({ notAlways: true });
      expect(t.startCollecting).not.toHaveBeenCalled();
    });

    it('answering the prompt with Don’t Allow shows the Don’t Allow card at once', async () => {
      let level: Permission = 'unknown';
      const r = await look(deps({ collectingOn: () => false, authorization: async () => level, startCollecting: async () => { level = 'denied'; return { started: false, denied: true }; } }), null);
      expect(r).toMatchObject({ denied: true, notAlways: false });
    });

    it('While Using / Allow Once: starts quietly and shows the Always card', async () => {
      const t = off('when-in-use');
      expect(await t.run()).toMatchObject({ notAlways: true, denied: false });
      expect(t.startCollecting).toHaveBeenCalledTimes(1);
    });
  });

  it('a phone that cannot answer leaves what is shown as it is', async () => {
    const r = await look(deps({ authorization: async () => { throw new Error('boom'); } }), null);
    expect(r).toMatchObject({ denied: null, notAlways: null });
  });
});
