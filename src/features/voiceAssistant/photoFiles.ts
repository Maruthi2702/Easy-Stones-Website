import { compressImage, fileToBase64 } from '../../utils/attachmentFiles';
import { fileCheck, newPhotoId } from './visitPhotos';
import type { VisitPhoto } from './visitPhotos';

/**
 * Turns picked files into visit photos: a photo made smaller on the phone (the Add visit form's own `compressImage`), a PDF as it is.
 * Files a visit doesn't take are left out, and the first reason is returned to show under the photos.
 */
export async function prepareFiles(files: File[]): Promise<{ photos: VisitPhoto[]; refused: string }> {
  const photos: VisitPhoto[] = [];
  let refused = '';
  for (const file of files) {
    const check = fileCheck(file);
    if ('refused' in check) { refused = refused || check.refused; continue; }
    try {
      const data = check.kind === 'image' ? await compressImage(file) : await fileToBase64(file);
      photos.push({ id: newPhotoId(), name: file.name || (check.kind === 'pdf' ? 'File' : 'Photo'), kind: check.kind, data, url: null, status: 'uploading' });
    } catch {
      refused = refused || `${file.name || 'That file'} couldn’t be read`;
    }
  }
  return { photos, refused };
}
