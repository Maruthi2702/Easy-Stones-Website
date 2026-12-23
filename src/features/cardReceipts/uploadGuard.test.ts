import { describe, expect, it } from 'vitest';
import { SLOW_AFTER_MS, UPLOAD_TIMEOUT_MS, uploadFailLine } from './uploadGuard';

describe('upload on a weak signal (audit R-03 / R-04)', () => {
  it('says slow before it gives up, and gives up in under a minute', () => {
    expect(SLOW_AFTER_MS).toBeLessThan(UPLOAD_TIMEOUT_MS);
    expect(UPLOAD_TIMEOUT_MS).toBeLessThanOrEqual(60_000);
  });
  it('names a timeout, otherwise uses the server’s words, otherwise a plain line', () => {
    expect(uploadFailLine(new Error('Couldn’t reach the server.'), true)).toMatch(/took too long/);
    expect(uploadFailLine(new Error('Storage is full'), false)).toBe('Storage is full');
    expect(uploadFailLine(new Error('  '), false)).toMatch(/Your photo is kept/);
    expect(uploadFailLine(null, false)).toMatch(/try again/i);
  });
});
