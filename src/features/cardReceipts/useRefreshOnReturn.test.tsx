// @vitest-environment jsdom
// Coming back to the tab (2026-12-18): the refresh runs once when the person returns, at most every REFRESH_GAP_MS, only while the tab
// is showing and only while the list it belongs to is on screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { REFRESH_GAP_MS } from './useCardReceipts';
import { useRefreshOnReturn } from './useRefreshOnReturn';

const visible = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
afterEach(() => { cleanup(); vi.restoreAllMocks(); visible('visible'); });

describe('useRefreshOnReturn', () => {
  it('refreshes on return after the gap, not before it, and not while hidden', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const refresh = vi.fn();
    renderHook(() => useRefreshOnReturn(refresh));
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS - 1);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).not.toHaveBeenCalled();
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS);
    visible('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).not.toHaveBeenCalled();
    visible('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_000_000 + 2 * REFRESH_GAP_MS);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('does nothing while inactive, starts counting when it becomes active, and stops listening on unmount', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const refresh = vi.fn();
    const { rerender, unmount } = renderHook(({ on }) => useRefreshOnReturn(refresh, on), { initialProps: { on: false } });
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS * 3);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).not.toHaveBeenCalled();
    rerender({ on: true });
    window.dispatchEvent(new Event('focus'));
    expect(refresh).not.toHaveBeenCalled(); // it was just read: the gap counts from now
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS * 4);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
    unmount();
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS * 6);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('calls the newest refresh, not the one from the first render', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const first = vi.fn(), second = vi.fn();
    const { rerender } = renderHook(({ f }) => useRefreshOnReturn(f), { initialProps: { f: first } });
    rerender({ f: second });
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS);
    window.dispatchEvent(new Event('focus'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
