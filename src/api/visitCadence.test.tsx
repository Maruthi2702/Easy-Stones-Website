// @vitest-environment jsdom
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act, cleanup } from '@testing-library/react';
import { useVisitsDue } from './visitCadence';

vi.mock('./authFetch', () => ({ authFetch: vi.fn() }));
const { authFetch } = await import('./authFetch');

const answer = { today: '2026-12-08', canViewTeam: true, people: [] };
beforeEach(() => {
  vi.mocked(authFetch).mockReset();
  vi.mocked(authFetch).mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});
afterEach(cleanup);

describe('the visits-due week is asked for once when two panels want it together', () => {
  it('shares one request between two hooks asking for the same people', async () => {
    const both = renderHook(() => ({ a: useVisitsDue('team'), b: useVisitsDue('team') }));
    await waitFor(() => expect(both.result.current.a.data).toEqual(answer));
    expect(both.result.current.b.data).toEqual(answer);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it('does not share between different people', async () => {
    const both = renderHook(() => ({ a: useVisitsDue('team'), b: useVisitsDue('me') }));
    await waitFor(() => expect(both.result.current.b.data).toEqual(answer));
    await waitFor(() => expect(both.result.current.a.data).toEqual(answer));
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it('a reload after the first answer asks again (never a stale answer)', async () => {
    const one = renderHook(() => useVisitsDue('team'));
    await waitFor(() => expect(one.result.current.data).toEqual(answer));
    act(() => one.result.current.reload());
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
  });

  it('a refresh key that differs between the two hooks keeps their requests apart', async () => {
    const both = renderHook(() => ({ a: useVisitsDue('team', true, 0), b: useVisitsDue('team', true, 1) }));
    await waitFor(() => expect(both.result.current.b.data).toEqual(answer));
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it('a failure reaches both and is not remembered', async () => {
    vi.mocked(authFetch).mockImplementationOnce(async () => new Response(JSON.stringify({ message: 'Nope' }), { status: 403 }));
    const both = renderHook(() => ({ a: useVisitsDue('team'), b: useVisitsDue('team') }));
    await waitFor(() => expect(both.result.current.a.error).toBe('Nope'));
    expect(both.result.current.b.error).toBe('Nope');
    act(() => both.result.current.a.reload());
    await waitFor(() => expect(both.result.current.a.data).toEqual(answer));
    expect(authFetch).toHaveBeenCalledTimes(2);
  });
});
