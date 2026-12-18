import { describe, expect, it } from 'vitest';
import { RECEIPTS_PATH, receiptIdIn, receiptPath, receiptUrl } from './receiptLink.ts';
import { linkAction } from './appLinks.ts';

const ID = '0123456789ABCDEF01234567';

describe('receiptPath', () => {
  it('names the receipt, in lower case', () => {
    expect(receiptPath(ID)).toBe('/sales?tab=card_receipts&receipt=0123456789abcdef01234567');
  });
  it('falls back to the page for anything that is not a receipt id', () => {
    for (const bad of [undefined, null, '', 'abc', 42, `${ID}0`, '../../x', 'a b']) expect(receiptPath(bad)).toBe(RECEIPTS_PATH);
  });
});

describe('receiptUrl', () => {
  it('joins the site address without doubling the slash', () => {
    expect(receiptUrl('https://x.test/', ID)).toBe('https://x.test/sales?tab=card_receipts&receipt=0123456789abcdef01234567');
  });
  it('is empty with no site address', () => { expect(receiptUrl('', ID)).toBe(''); });
});

describe('receiptIdIn', () => {
  it('reads the receipt from a query string', () => {
    expect(receiptIdIn('?tab=card_receipts&receipt=0123456789abcdef01234567')).toBe('0123456789abcdef01234567');
  });
  it('ignores a missing or malformed one', () => {
    expect(receiptIdIn('')).toBe('');
    expect(receiptIdIn('?tab=card_receipts')).toBe('');
    expect(receiptIdIn('?receipt=nope')).toBe('');
  });
  it('round-trips what receiptPath builds', () => {
    expect(receiptIdIn(receiptPath(ID).split('?')[1]!)).toBe(ID.toLowerCase());
  });
});

describe('as an app link', () => {
  it('opens in the app, on the Credit Card Receipts tab', () => {
    expect(linkAction(`https://easystones.test${receiptPath(ID)}`, ['easystones.test'])).toEqual({ path: receiptPath(ID), tab: 'card_receipts' });
  });
});
