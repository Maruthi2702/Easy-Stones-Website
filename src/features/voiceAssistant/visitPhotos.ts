/**
 * PHOTOS ON A VOICE VISIT (2026-12-20; mockup: the "Adding photos" board of the claude.ai artifact "Voice assistant redesign mockup").
 * A rep adds photos or PDFs to the visit from the card's Add photos button, before saving or from the saved bar after. Each one is
 * made smaller on the phone (photos), uploads at once, and its link is what is saved; one whose upload failed is saved as the file
 * itself, which the server stores (the Add visit form's own rule, useVisitEditor). Rules here, tested in visitPhotos.test.ts.
 */

/** The Add visit form's limit, per file. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type PhotoKind = 'image' | 'pdf';
export type VisitPhoto = {
  id: string;
  name: string;
  kind: PhotoKind;
  /** The file as a data URL (the thumbnail, and what is saved if the upload failed). */
  data: string;
  /** The stored link once uploaded; null while uploading or when the upload failed. */
  url: string | null;
  status: 'uploading' | 'ready';
};

/** Where the Add photos sheet adds to: the visit being logged, or the one just saved. */
export type PhotoTarget = 'visit' | 'saved';

/** What a picked file is: a photo, a PDF, or not something a visit takes (and why). */
export function fileCheck(file: { name: string; type: string; size: number }): { kind: PhotoKind } | { refused: string } {
  if (file.size > MAX_FILE_BYTES) return { refused: `${file.name || 'That file'} is over 25 MB` };
  if (String(file.type).startsWith('image/')) return { kind: 'image' };
  if (file.type === 'application/pdf') return { kind: 'pdf' };
  return { refused: `${file.name || 'That file'} isn’t a photo or a PDF` };
}

/** What the visit save is given: each photo's link, or the file itself when its upload didn't land. */
export const photoValues = (photos: VisitPhoto[]): string[] => photos.map((p) => p.url || p.data).filter(Boolean);

export const uploadingCount = (photos: VisitPhoto[]): number => photos.filter((p) => p.status === 'uploading').length;

/** "None yet", "Uploading 1 of 2…", "1 photo", "3 photos" (a PDF counts as a file). */
export function photoSummary(photos: VisitPhoto[]): string {
  if (!photos.length) return 'None yet';
  const up = uploadingCount(photos);
  if (up) return `Uploading ${up} of ${photos.length}…`;
  return countWords(photos.length, photos.every((p) => p.kind === 'image'));
}

export const countWords = (n: number, allPhotos = true): string => {
  const word = allPhotos ? 'photo' : 'file';
  return `${n} ${word}${n === 1 ? '' : 's'}`;
};

const norm = (text: string) => String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
const PICTURE = '(photo|photos|picture|pictures|pic|pics|image|images|snap|snapshot)';

/**
 * Said to add a photo: "add a photo", "take a picture of the slab", "can I attach some photos". Only a short command counts, so a
 * visit described with "took photos of the kitchen" in it is still sent as the visit. An iPhone won't open the camera without a tap,
 * so this only points at the button.
 */
export function isPhotoWords(text: string): boolean {
  const t = norm(text);
  if (!t || t.split(' ').length > 9) return false;
  return new RegExp(`\\b(add|take|attach|upload|snap|include|put)\\b.*\\b${PICTURE}\\b`).test(t)
    || new RegExp(`^(a )?${PICTURE}( please)?$`).test(t);
}

let seq = 0;
export const newPhotoId = (): string => `p${Date.now().toString(36)}${(seq += 1).toString(36)}`;
