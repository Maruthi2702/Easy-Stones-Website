import { describe, expect, it } from 'vitest';
import { fileCheck, isPhotoWords, MAX_FILE_BYTES, photoSummary, photoValues } from './visitPhotos';
import type { VisitPhoto } from './visitPhotos';

const p = (over: Partial<VisitPhoto> = {}): VisitPhoto => ({ id: 'a', name: 'a.jpg', kind: 'image', data: 'data:image/jpeg;base64,AA', url: null, status: 'ready', ...over });

describe('visit photos', () => {
  it('takes photos and PDFs up to 25 MB, and says why it refuses anything else', () => {
    expect(fileCheck({ name: 'a.jpg', type: 'image/jpeg', size: 10 })).toEqual({ kind: 'image' });
    expect(fileCheck({ name: 'a.heic', type: 'image/heic', size: 10 })).toEqual({ kind: 'image' });
    expect(fileCheck({ name: 'q.pdf', type: 'application/pdf', size: 10 })).toEqual({ kind: 'pdf' });
    expect(fileCheck({ name: 'clip.mov', type: 'video/quicktime', size: 10 })).toEqual({ refused: 'clip.mov isn’t a photo or a PDF' });
    expect(fileCheck({ name: 'big.jpg', type: 'image/jpeg', size: MAX_FILE_BYTES + 1 })).toEqual({ refused: 'big.jpg is over 25 MB' });
  });
  it('saves each photo’s link, or the file itself when its upload did not land', () => {
    expect(photoValues([p({ url: 'https://cdn/a.jpg' }), p({ id: 'b', data: 'data:b' })])).toEqual(['https://cdn/a.jpg', 'data:b']);
  });
  it('sums the photos up for the card', () => {
    expect(photoSummary([])).toBe('None yet');
    expect(photoSummary([p(), p({ id: 'b', status: 'uploading' })])).toBe('Uploading 1 of 2…');
    expect(photoSummary([p()])).toBe('1 photo');
    expect(photoSummary([p(), p({ id: 'b' })])).toBe('2 photos');
    expect(photoSummary([p(), p({ id: 'b', kind: 'pdf' })])).toBe('2 files');
  });
  it('hears a short ask for a photo, never a visit described with photos in it', () => {
    for (const t of ['add a photo', 'Take a picture of the slab', 'can I attach some photos', 'photos', 'add pictures please', 'snap a pic']) expect(isPhotoWords(t)).toBe(true);
    for (const t of ['', 'dropped off samples and took photos of the kitchen remodel they are planning', 'yes save it', 'Cascade Fabrication', 'they want a quote']) expect(isPhotoWords(t)).toBe(false);
  });
});
