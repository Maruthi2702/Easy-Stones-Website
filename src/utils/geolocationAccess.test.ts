import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  shouldAutoLocate, freshPosition, withStart, startFromHere, warmPosition, readLastPosition, rememberPosition, locationWasOk, locationWasRefused, forgetLocationOk, locationPermission, locationErrorMessage
} from './geolocationAccess';

const store = new Map();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('window', { localStorage: {
    getItem: (k: unknown) => (store.has(k) ? store.get(k) : null),
    setItem: (k: unknown, v: unknown) => store.set(k, String(v)),
    removeItem: (k: unknown) => store.delete(k)
  } });
});
afterEach(() => vi.unstubAllGlobals());

describe('shouldAutoLocate', () => {
  it('follows quietly when the browser says it is allowed', () => {
    expect(shouldAutoLocate('granted', false)).toBe(true);
    expect(shouldAutoLocate('granted', true)).toBe(true);
  });
  it('asks as the map opens when the browser says to prompt or cannot say', () => {
    expect(shouldAutoLocate('prompt', false)).toBe(true);
    expect(shouldAutoLocate('unknown', false)).toBe(true);
  });
  it('never asks when the browser says denied, nor again after a refusal', () => {
    expect(shouldAutoLocate('denied', false)).toBe(false);
    expect(shouldAutoLocate('prompt', true)).toBe(false);
    expect(shouldAutoLocate('unknown', true)).toBe(false);
  });
});

describe('a refusal', () => {
  it('is remembered until a fix works again', () => {
    expect(locationWasRefused()).toBe(false);
    forgetLocationOk();
    expect(locationWasRefused()).toBe(true);
    rememberPosition({ lat: 47.6, lng: -122.3 });
    expect(locationWasRefused()).toBe(false);
  });
});

describe('the last position', () => {
  it('is remembered with the fact that location works', () => {
    expect(readLastPosition()).toBeNull();
    rememberPosition({ lat: 47.6, lng: -122.3 });
    expect(readLastPosition()).toEqual({ lat: 47.6, lng: -122.3 });
    expect(locationWasOk()).toBe(true);
  });
  it('forgets that location works when the browser refuses, but keeps where we last were', () => {
    rememberPosition({ lat: 47.6, lng: -122.3 });
    forgetLocationOk();
    expect(locationWasOk()).toBe(false);
    expect(readLastPosition()).toEqual({ lat: 47.6, lng: -122.3 });
  });
  it('ignores a point that is not one', () => {
    rememberPosition({ lat: 'x', lng: 1 });
    rememberPosition({ lat: 200, lng: 0 });
    expect(readLastPosition()).toBeNull();
    store.set('rp_last_position', '{not json');
    expect(readLastPosition()).toBeNull();
  });
  it('works when storage is unavailable', () => {
    vi.stubGlobal('window', { localStorage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } } });
    expect(() => rememberPosition({ lat: 1, lng: 1 })).not.toThrow();
    expect(readLastPosition()).toBeNull();
    expect(locationWasOk()).toBe(false);
  });
});

describe('locationPermission', () => {
  it('reads the browser’s answer', async () => {
    vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'granted' }) } });
    expect(await locationPermission()).toBe('granted');
  });
  it('says unknown where the browser cannot tell', async () => {
    vi.stubGlobal('navigator', {});
    expect(await locationPermission()).toBe('unknown');
    vi.stubGlobal('navigator', { permissions: { query: async () => { throw new Error('unsupported'); } } });
    expect(await locationPermission()).toBe('unknown');
  });
});

describe('locationErrorMessage', () => {
  it('says switched off only for a refusal, in the app\'s own words inside the app', () => {
    expect(locationErrorMessage(1, false)).toMatch(/browser’s site settings/);
    expect(locationErrorMessage(1, true)).toMatch(/Settings → Easy Surfaces/);
  });
  it('calls a timeout or unavailable reading a try-again, never "switched off"', () => {
    expect(locationErrorMessage(3, true)).toMatch(/try again/);
    expect(locationErrorMessage(2, false)).not.toMatch(/switched off/);
    expect(locationErrorMessage(undefined, false)).not.toMatch(/switched off/);
  });
});


describe('starting a Directions link from where the rep is', () => {
  const dir = 'https://www.google.com/maps/dir/?api=1&destination=47.6%2C-122.3';
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('adds the position as the start only while it is fresh, and never to a link that has one or is not Google\'s', () => {
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    rememberPosition({ lat: 47.5, lng: -122.2 });
    expect(freshPosition()).toEqual({ lat: 47.5, lng: -122.2 });
    expect(withStart(dir)).toBe('https://www.google.com/maps/dir/?origin=47.5%2C-122.2&api=1&destination=47.6%2C-122.3');
    expect(withStart(dir + '&origin=1,2')).toBe(dir + '&origin=1,2');
    expect(withStart('https://maps.apple.com/?daddr=x')).toBe('https://maps.apple.com/?daddr=x');
    vi.setSystemTime(new Date('2026-12-16T12:03:00Z'));
    expect(freshPosition()).toBeNull();
    expect(withStart(dir)).toBe(dir);
  });
  it('rewrites the clicked link\'s address just before it is followed', () => {
    vi.setSystemTime(new Date('2026-12-16T13:00:00Z'));
    rememberPosition({ lat: 1, lng: 2 });
    const link = { href: dir };
    startFromHere({ currentTarget: link });
    expect(link.href).toContain('origin=1%2C2');
  });
  it('asks nothing of a screen that only shows a link unless location is already allowed', async () => {
    vi.setSystemTime(new Date('2026-12-16T15:00:00Z'));
    const geolocation = { getCurrentPosition: vi.fn((_ok: unknown, fail: () => void) => fail()) };
    vi.stubGlobal('navigator', { geolocation, permissions: { query: async () => ({ state: 'prompt' }) } });
    await warmPosition(false);
    expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
    await warmPosition(true);
    expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
  });
});
