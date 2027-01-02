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

// 2026-12-31, Easy's story tests on the real Moda catalog.
describe('never the wrong name, never a word lost', () => {
  const moda = indexNames(['Calacatta Mia', 'Calacatta Mia Gold', 'Calacatta Umi', 'Calacatta Wow', 'Calacatta Venato', 'Nero Marquina', 'Shadow', 'Crystal', 'Olympic', 'Cosmic']);
  it('a one-word phrase is not a two-word name whose second word is silent ("kalakata" is not "Calacatta Wow")', () => {
    expect(fixNames('the kalakata slab', moda).text).toBe('the kalakata slab');
  });
  it('two names that sound alike are left as said', () => {
    expect(fixNames('they want kalakata mia', moda).text).toBe('they want kalakata mia');
  });
  it('a longer name still wins when all of it was said', () => {
    expect(fixNames('they want kalakata mia gold', moda).text).toBe('they want Calacatta Mia Gold');
  });
  it('an everyday word that is a one-word stone name is not changed', () => {
    const r = fixNames('crystal clear, olympic size, cosmic prices, a shadow on the slab', moda);
    expect(r).toEqual({ text: 'crystal clear, olympic size, cosmic prices, a shadow on the slab', fixed: 0 });
  });
  it('a name never takes in the word after a comma', () => {
    expect(fixNames('they liked the Calacatta Venato, I need to send samples', moda).text).toBe('they liked the Calacatta Venato, I need to send samples');
    expect(fixNames('they liked calacatta venato i need samples', moda).text).toBe('they liked Calacatta Venato i need samples');
  });
  it('a misheard name is still fixed, with the word after it kept', () => {
    expect(fixNames('showed neero marquina today', moda)).toEqual({ text: 'showed Nero Marquina today', fixed: 1 });
    expect(fixNames('log smith grant it today', indexNames(['Smith Granite']))).toEqual({ text: 'log Smith Granite today', fixed: 1 });
    expect(fixNames('smith grant it yesterday we talked', indexNames(['Smith Granite'])).text).toBe('Smith Granite yesterday we talked');
  });
});
