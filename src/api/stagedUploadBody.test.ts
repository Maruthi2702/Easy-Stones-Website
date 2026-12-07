import { describe, expect, it } from 'vitest';
import { dataUrlBody, fileBody } from './stagedUpload';

describe('what a small file sends (nothing is staged, so the old requests are unchanged)', () => {
  it('fileBody is the multipart form with the file and the other fields', async () => {
    const body = await fileBody(new File(['x'], 'a.xlsx'), 'statement', { issuer: 'encore', skipped: undefined });
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get('issuer')).toBe('encore');
    expect(form.has('skipped')).toBe(false);
    expect((form.get('file') as File).name).toBe('a.xlsx');
  });
  it('fileBody can name the file field', async () => {
    const form = await fileBody(new File(['x'], 'p.jpg'), 'product-image', {}, { field: 'image' }) as FormData;
    expect(form.has('image')).toBe(true);
  });
  it('dataUrlBody is the JSON the routes took before', async () => {
    expect(JSON.parse(await dataUrlBody('data:image/jpeg;base64,AAAA', 'receipt', { hash: 'h' }))).toEqual({ hash: 'h', data: 'data:image/jpeg;base64,AAAA' });
  });
});
