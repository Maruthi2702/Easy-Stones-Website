import { describe, expect, it } from 'vitest';
import { THUMB_WIDTH, thumbUrl, thumbWidthOf } from './receiptFile.ts';

describe('a list row’s small picture (audit R-06)', () => {
  it('reads only a sane whole width', () => {
    expect(thumbWidthOf('240')).toBe(240);
    for (const bad of [undefined, '', '0', '63', '601', '9999', '24.5', '-240', 'abc', '240px', ['240'], 240]) expect(thumbWidthOf(bad)).toBe(0);
  });
  it('asks for it only on our own private receipt photos', () => {
    const photo = '/api/card-receipts/files/img_1797990000000_0123456789abcdef01234567.jpg';
    expect(thumbUrl(photo)).toBe(`${photo}?w=${THUMB_WIDTH}`);
    expect(thumbUrl('/api/card-receipts/files/pdf_1797990000000_0123456789abcdef01234567.pdf')).toContain('.pdf');
    expect(thumbUrl('/api/card-receipts/files/pdf_1797990000000_0123456789abcdef01234567.pdf')).not.toContain('?w=');
    expect(thumbUrl('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
    expect(thumbUrl('')).toBe('');
  });
});
