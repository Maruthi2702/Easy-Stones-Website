import { describe, it, expect } from 'vitest';
import { isCrossSiteWrite } from './originGuard.ts';

const SITE = 'easystones.onrender.com';
const allowed = ['http://localhost:5173', 'https://easystones.onrender.com', undefined, 'https://maruthi2702.github.io'];
const write = (origin: string | undefined, over: Partial<Parameters<typeof isCrossSiteWrite>[0]> = {}) =>
  isCrossSiteWrite({ method: 'POST', origin, hosts: [SITE, undefined], allowed, ...over });

describe('isCrossSiteWrite', () => {
  it('lets our own page write', () => {
    expect(write(`https://${SITE}`)).toBe(false);
  });

  it('refuses a write another site started', () => {
    expect(write('https://evil.example')).toBe(true);
    expect(write('https://easystones.onrender.com.evil.example')).toBe(true);
    expect(write('http://easystones.onrender.com:81')).toBe(true);
  });

  it('refuses a sandboxed frame or a file ("null") and nonsense', () => {
    expect(write('null')).toBe(true);
    expect(write('not a url')).toBe(true);
  });

  it('lets through what has no Origin: curl, servers, the phone app\'s own calls', () => {
    expect(write(undefined)).toBe(false);
  });

  it('never blocks a read', () => {
    expect(write('https://evil.example', { method: 'GET' })).toBe(false);
    expect(write('https://evil.example', { method: 'OPTIONS' })).toBe(false);
  });

  it('blocks every kind of write', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
      expect(write('https://evil.example', { method })).toBe(true);
    }
  });

  it('accepts the listed origins (localhost in development, GitHub Pages) with or without a trailing slash', () => {
    expect(write('http://localhost:5173', { hosts: ['localhost:3000'] })).toBe(false);
    expect(write('https://maruthi2702.github.io', { hosts: [SITE] })).toBe(false);
    expect(write('https://maruthi2702.github.io/', { hosts: [SITE] })).toBe(false);
  });

  it('follows the forwarded host when a proxy rewrote Host', () => {
    expect(write('https://app.example.com', { hosts: ['internal-render-host', 'app.example.com'] })).toBe(false);
    expect(write('https://app.example.com', { hosts: ['internal-render-host', 'app.example.com, other'] })).toBe(false);
    expect(write('https://app.example.com', { hosts: ['internal-render-host', undefined] })).toBe(true);
  });
});
