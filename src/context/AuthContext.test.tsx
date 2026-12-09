// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act, cleanup } from '@testing-library/react';
import { useAuth } from './AuthContext';
import { AuthProvider } from './AuthProvider';
import { clearListCache, globalPartnersCache } from '../features/customers/list/listOptions';

vi.mock('../api/deliverySchedule', () => ({ clearScheduleCache: vi.fn() }));
vi.mock('../api/customerOptions', () => ({ clearCustomers: vi.fn() }));
vi.mock('../utils/dataCache', () => ({ clearAllCache: vi.fn() }));
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let verifyStatus = 200, valid = true;
beforeEach(() => {
  clearListCache();
  verifyStatus = 200; valid = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/verify')) return reply({ valid, authType: 'admin', role: 'sales_rep' }, verifyStatus);
    if (url.endsWith('/token')) return reply({ token: 'isolated-test-token' });
    return reply({ _id: 'u1', username: 'rep', role: 'sales_rep', permissions: [] });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const open = () => renderHook(() => useAuth(), { wrapper: AuthProvider });
describe('recoverable authentication failures', () => {
  it.each([429, 500, 503])('keeps initial HTTP %s verification failure separate from invalid login', async status => {
    verifyStatus = status;
    const { result } = open();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user).toBeNull(); expect(result.current.authError).toContain('could not verify');
    verifyStatus = 200;
    act(() => result.current.retryAuth());
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    expect(result.current.authError).toBeNull();
  });
  it('preserves the existing identity during a temporary silent recheck failure', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    verifyStatus = 429;
    await act(async () => { await result.current.checkAuth({ silent: true }); });
    expect(result.current.user?._id).toBe('u1'); expect(result.current.authError).toBeTruthy();
  });
  it('still clears identity when the server explicitly reports an invalid session', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    globalPartnersCache.remembered = { partners: [{ _id: 'private-customer' }] };
    valid = false;
    await act(async () => { await result.current.checkAuth({ silent: true }); });
    expect(result.current.user).toBeNull(); expect(result.current.authError).toBeNull();
    expect(Object.keys(globalPartnersCache)).toHaveLength(0);
  });
  it('treats a temporary profile-load failure as recoverable too', async () => {
    vi.mocked(fetch).mockImplementation(async (url) => String(url).endsWith('/verify')
      ? reply({ valid: true, authType: 'admin' }) : String(url).endsWith('/token') ? reply({}) : reply({}, 503));
    const { result } = open();
    await waitFor(() => expect(result.current.authError).toBeTruthy());
    expect(result.current.loading).toBe(false);
  });
});

describe('start-up asks for the token and the profile together', () => {
  it('sends the profile request without waiting for the token answer', async () => {
    let releaseToken: () => void = () => {};
    const tokenHeld = new Promise<void>((resolve) => { releaseToken = resolve; });
    const seen: string[] = [];
    vi.mocked(fetch).mockImplementation(async (url) => {
      const u = String(url); seen.push(u.split('/api/')[1] || u);
      if (u.endsWith('/verify')) return reply({ valid: true, authType: 'admin', role: 'sales_rep' });
      if (u.endsWith('/token')) { await tokenHeld; return reply({ token: 'late-token' }); }
      return reply({ _id: 'u1', username: 'rep', role: 'sales_rep', permissions: [] });
    });
    const { result } = open();
    await waitFor(() => expect(seen).toContain('user/me'));      // asked while the token is still outstanding
    expect(result.current.user).toBeNull();                       // …but nobody is signed in until both are back
    expect(result.current.loading).toBe(true);
    releaseToken();
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    expect(seen).toEqual(['auth/verify', 'auth/token', 'user/me']);
  });

  it('still signs in when the token call fails', async () => {
    vi.mocked(fetch).mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith('/verify')) return reply({ valid: true, authType: 'admin', role: 'sales_rep' });
      if (u.endsWith('/token')) throw new Error('offline');
      return reply({ _id: 'u1', username: 'rep', role: 'sales_rep', permissions: [] });
    });
    const { result } = open();
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    expect(result.current.authError).toBeNull();
  });

  it('keeps the token the server gave', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.user?._id).toBe('u1'));
    const { getAuthToken } = await import('../api/authToken');
    expect(getAuthToken()).toBe('isolated-test-token');
  });
});
