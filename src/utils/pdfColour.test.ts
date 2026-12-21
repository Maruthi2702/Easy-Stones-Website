// A colour made on first use (so pdf-lib isn't touched while the server loads), once, and the same one after.
import { describe, expect, it, vi } from 'vitest';

const rgb = vi.fn((red: number, green: number, blue: number) => ({ type: 'RGB', red, green, blue }));
vi.mock('pdf-lib', () => ({ rgb }));
const { pdfColour } = await import('./pdfColour.ts');

describe('pdfColour', () => {
  it('asks pdf-lib for nothing until the colour is first used, then once', () => {
    const ink = pdfColour(0.07, 0.08, 0.09);
    expect(rgb).not.toHaveBeenCalled();
    const first = ink();
    expect(first).toEqual({ type: 'RGB', red: 0.07, green: 0.08, blue: 0.09 });
    expect(ink()).toBe(first);
    expect(rgb).toHaveBeenCalledTimes(1);
  });
});
