// The voice screen's layout rules (2026-12-20, from Krish's screenshots on build 23). jsdom draws nothing, so these pin the CSS that
// keeps each fix in place; the screen tests (voiceAssistant.easy.test.tsx) pin the markup the rules hang on. Never checked in a real
// browser or on a real iPhone from here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(new URL('./VoiceAssistant.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every declaration given to exactly this selector (in any rule whose selector list names it), last one winning, media rules included. */
function rule(selector: string, media?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const scope = media ? (CSS.split(media)[1] ?? '') : CSS;
  for (const m of scope.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const names = m[1].split(',').map((x) => x.trim());
    if (!names.includes(selector)) continue;
    for (const d of m[2].split(';')) {
      const at = d.indexOf(':');
      if (at > 0) out[d.slice(0, at).trim()] = d.slice(at + 1).trim();
    }
  }
  return out;
}

describe('the header stays one line', () => {
  it('the caption never wraps and a long customer name ends in "…"', () => {
    expect(rule('.va-caption')).toMatchObject({ 'white-space': 'nowrap', 'min-width': '0', flex: '1 1 auto' });
    expect(rule('.va-caption-text')).toMatchObject({ overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': '0' });
  });
  it('the sound button is the speaker icon alone, a fixed circle beside the ✕', () => {
    expect(rule('.va-mute')).toMatchObject({ flex: 'none', width: '36px', height: '36px', 'border-radius': '50%' });
    expect(rule('.va-head-btns')).toMatchObject({ flex: 'none' });
    expect(CSS).not.toMatch(/\.va-mute span/);
  });
  it('the ✕ is the form template\'s, not a look of its own', () => {
    expect(CSS).not.toMatch(/\.va-x\s*\{/);
  });
});

describe('the logo keeps its shape while Easy works', () => {
  it('pulses instead of turning edge-on', () => {
    // (Reduced motion turns it off further down, so the rule itself is checked, not the last word on it.)
    expect(CSS).toMatch(/\.va-logo\.is-spinning \{ animation: va-breathe /);
    expect(CSS).toMatch(/@keyframes va-breathe/);
    expect(CSS).not.toMatch(/rotateY/);
  });
});

describe('Easy\'s question is never hidden by the card', () => {
  it('the card gives way and scrolls inside itself; the conversation keeps room for a question and an answer', () => {
    expect(rule('.va-vcard')).toMatchObject({ flex: '0 1 auto', 'min-height': '0', 'overflow-y': 'auto' });
    const convo = rule('.va-convo');
    expect(convo.flex).toBe('1 1 auto');
    expect(parseInt(convo['min-height'], 10)).toBeGreaterThanOrEqual(150);
  });
  it('a long value shows four lines on the card (the whole of it opens with a tap)', () => {
    expect(rule('.va-vrow-value')).toMatchObject({ '-webkit-line-clamp': '4', overflow: 'hidden' });
  });
  it('the first Add photos button is a compact row, not a photo-sized box', () => {
    expect(parseInt(rule('.va-photos-add.is-first')['min-height'], 10)).toBeLessThan(parseInt(rule('.va-photos-add')['min-height'], 10));
  });
});
