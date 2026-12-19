import { describe, expect, it } from 'vitest';
import { PAUSE_MS, THINKING_PAUSE_MS, pauseAfter } from './assistantFormat';

describe('pauseAfter: how long a quiet spell may last before the words are sent', () => {
  it('gives a finished-sounding sentence the ordinary pause', () => {
    expect(pauseAfter('log a visit at cascade fabrication dropped samples')).toBe(PAUSE_MS);
    expect(pauseAfter('they want a quote, follow up friday.')).toBe(PAUSE_MS);
  });
  it('waits longer when the words stop on a connector, a filler or a comma', () => {
    for (const t of ['log a visit at smith granite and', 'I met with the owner but', 'talked about the samples, ', 'they said um', 'dropped off samples with the']) {
      expect(pauseAfter(t)).toBe(THINKING_PAUSE_MS);
    }
  });
  it('waits longer when only a few words have been said', () => {
    expect(pauseAfter('log a visit')).toBe(THINKING_PAUSE_MS);
  });
  it('is short enough to feel like a conversation, but never back to the 1.8 s that cut people off mid-thought', () => {
    expect(PAUSE_MS).toBeGreaterThanOrEqual(2500);
    expect(PAUSE_MS).toBeLessThan(5000);
    expect(THINKING_PAUSE_MS).toBeGreaterThan(PAUSE_MS);
    expect(pauseAfter('')).toBe(PAUSE_MS);
  });
});
