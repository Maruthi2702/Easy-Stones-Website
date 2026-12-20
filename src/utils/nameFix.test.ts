import { describe, expect, it } from 'vitest';
import { fixNames, indexNames } from './nameFix.ts';

const CATALOG = ['Calacatta Gold', 'Statuario Venato', 'Taj Mahal', 'Smith Granite', 'Cascade Fabrication', 'Onyx', 'Absolute Black', 'Calacatta Gold '];
const idx = indexNames(CATALOG);

describe('fixing mis-heard names before the story is sorted', () => {
  it('replaces a phrase that sounds like exactly one name, keeping the words around it', () => {
    expect(fixNames('We dropped Calcutta gold samples today.', idx)).toEqual({ text: 'We dropped Calacatta Gold samples today.', fixed: 1 });
    expect(fixNames('they liked cala cotta gold and taj mahal', idx).text).toBe('they liked Calacatta Gold and Taj Mahal');
    expect(fixNames('met at smith grant it', idx).text).toBe('met at Smith Granite');
  });
  it('leaves a name already said right, ordinary words, and an empty text alone', () => {
    expect(fixNames('Calacatta Gold is in stock', idx)).toEqual({ text: 'Calacatta Gold is in stock', fixed: 0 });
    expect(fixNames('we talked about the program on its own', idx).fixed).toBe(0);
    expect(fixNames('', idx)).toEqual({ text: '', fixed: 0 });
    expect(fixNames('anything', indexNames([]))).toEqual({ text: 'anything', fixed: 0 });
  });
  it('never fixes a short one-word name, or half a name', () => {
    expect(indexNames(['Onyx']).byFirst.size).toBe(0);
    expect(fixNames('the gold one', idx).text).toBe('the gold one');
  });
  it('leaves a phrase the admins listed as theirs', () => {
    expect(fixNames('Calcutta gold', idx, new Set(['calcutta gold'])).text).toBe('Calcutta gold');
  });
  it('does not pick when two names are equally close', () => {
    const twins = indexNames(['Smith Granite Kent', 'Smith Granite Tacoma']);
    expect(fixNames('smyth granite', twins).fixed).toBe(0);
  });
  it('stays quick with thousands of names', () => {
    const many = indexNames(Array.from({ length: 5000 }, (_, i) => `Stone Works ${i} Ltd ${String.fromCharCode(65 + (i % 26))}x`).concat(CATALOG));
    const story = 'I met Jeff at the shop and we went through the Calcutta gold and the stat to areo venato slabs, he will call next week. '.repeat(10);
    const t = performance.now();
    const out = fixNames(story, many);
    expect(performance.now() - t).toBeLessThan(500);
    expect(out.text).toContain('Calacatta Gold');
  });
});

describe('several name lists at once', () => {
  it('searches the catalog and the rep\'s customers together', () => {
    const customers = indexNames(['Summit Countertops']);
    expect(fixNames('at some it counter tops with calcutta gold', [idx, customers]).text).toBe('at Summit Countertops with Calacatta Gold');
  });
});
