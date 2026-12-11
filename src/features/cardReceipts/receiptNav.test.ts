import { describe, expect, it } from 'vitest';
import { neighboursOf, neighbourImageUrls, stepFor } from './receiptNav';

describe('neighboursOf', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('gives the place and both neighbours in the middle', () => {
    expect(neighboursOf(ids, 'b')).toEqual({ position: 2, total: 4, prevId: 'a', nextId: 'c' });
  });
  it('has no previous at the first and no next at the last, and never wraps', () => {
    expect(neighboursOf(ids, 'a')).toMatchObject({ position: 1, prevId: null, nextId: 'b' });
    expect(neighboursOf(ids, 'd')).toMatchObject({ position: 4, prevId: 'c', nextId: null });
  });
  it('is null for a list of one, an empty list, or a receipt that is not on the list', () => {
    expect(neighboursOf(['a'], 'a')).toBeNull();
    expect(neighboursOf([], 'a')).toBeNull();
    expect(neighboursOf(ids, 'zzz')).toBeNull();
  });
});

describe('stepFor', () => {
  const press = (key: string, extra: object = {}) => stepFor({ key, target: { tagName: 'DIV' }, ...extra });
  it('reads ↓ / J as next and ↑ / K as previous', () => {
    expect(press('ArrowDown')).toBe(1);
    expect(press('j')).toBe(1);
    expect(press('J')).toBe(1);
    expect(press('ArrowUp')).toBe(-1);
    expect(press('k')).toBe(-1);
  });
  it('ignores other keys', () => {
    expect(press('Enter')).toBe(0);
    expect(press('Escape')).toBe(0);
    expect(press('x')).toBe(0);
  });
  it('ignores a key typed into a box, however it is spelled', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) expect(stepFor({ key: 'j', target: { tagName } })).toBe(0);
    expect(stepFor({ key: 'ArrowDown', target: { tagName: 'DIV', isContentEditable: true } })).toBe(0);
  });
  it('ignores a key with a modifier held, one already handled, or part of an IME composition', () => {
    expect(press('ArrowDown', { metaKey: true })).toBe(0);
    expect(press('ArrowDown', { ctrlKey: true })).toBe(0);
    expect(press('ArrowDown', { altKey: true })).toBe(0);
    expect(press('j', { shiftKey: true })).toBe(0);
    expect(press('ArrowDown', { defaultPrevented: true })).toBe(0);
    expect(press('j', { isComposing: true })).toBe(0);
  });
});

describe('neighbourImageUrls', () => {
  const list = [
    { id: 'a', receiptUrl: '/api/card-receipts/files/a.jpg' },
    { id: 'b', receiptUrl: '/api/card-receipts/files/b.jpg' },
    { id: 'c', receiptUrl: '/api/card-receipts/files/c.pdf' },
    { id: 'd', receiptUrl: '' },
    { id: 'e', receiptUrl: '/api/card-receipts/files/e.jpg' }
  ];
  it('gives the next and previous photos, leaving out PDFs and receipts with no file', () => {
    expect(neighbourImageUrls(list, 'b')).toEqual(['/api/card-receipts/files/a.jpg']);
    expect(neighbourImageUrls(list, 'd')).toEqual(['/api/card-receipts/files/e.jpg']);
    expect(neighbourImageUrls(list, 'a')).toEqual(['/api/card-receipts/files/b.jpg']);
  });
  it('gives nothing for an id that is not on the list', () => {
    expect(neighbourImageUrls(list, 'zzz')).toEqual([]);
  });
});
