/**
 * Big files go browser → S3 → server, never through a Lambda (6 MB request limit).
 *
 *   1. POST /api/uploads/presign  → the server decides the key (`staged/<person>/…`) and the size limit and answers
 *      a form POST for S3 (src/services/s3Presign.ts).
 *   2. The browser posts the file to S3.
 *   3. It then calls the route it always called (Team Files' upload, say) with JSON `{ stagedKey, filename, … }`
 *      instead of a multipart file. `stagedOr(multer)` reads the staged object and presents it as `req.file`, so the
 *      route cannot tell the difference and keeps every one of its checks.
 *
 * Only the person who staged a key can use it, and a key is used once (it is deleted after it is read; the bucket's
 * lifecycle rule deletes `staged/` after a day for the ones nobody used). Off unless STAGED_UPLOADS=on and the file
 * store is S3: the presign route answers 404, the app sends files the way it always did.
 */
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { FileStore } from './fileStore.ts';

export const STAGED_PREFIX = 'staged/';
export const STAGE_OVER_BYTES = 4 * 1024 * 1024;

/** What may be staged and how big, by purpose; the route that adopts a file still checks its own rules. */
export const PURPOSES = { 'team-files': { maxBytes: 200 * 1024 * 1024 } } as const;
export type Purpose = keyof typeof PURPOSES;
export const isPurpose = (v: unknown): v is Purpose => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PURPOSES, v);

export const stagingEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  String(env.STAGED_UPLOADS ?? '').toLowerCase() === 'on' && String(env.FILE_STORE ?? '').toLowerCase() === 's3' && Boolean(env.FILES_BUCKET);

const safeName = (name: string) => name.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '.').replace(/^\./, '').slice(-80) || 'file';

export const stagedKeyFor = (userId: string, filename: string, random: string = randomBytes(12).toString('hex')) =>
  `${STAGED_PREFIX}${String(userId).replace(/[^A-Za-z0-9_-]/g, '')}/${random}-${safeName(filename)}`;

/** Only the person's own staged keys, and nothing that climbs out of the folder. */
export const isStagedKeyFor = (key: unknown, userId: string): key is string =>
  typeof key === 'string' && key.startsWith(`${STAGED_PREFIX}${String(userId).replace(/[^A-Za-z0-9_-]/g, '')}/`) && !key.includes('..') && key.length < 300;

type AdoptDeps = { store: () => Pick<FileStore, 'get' | 'remove'> | null; userIdOf: (req: Request) => string };

/**
 * Wraps a multer middleware: a request carrying `stagedKey` in its JSON body gets `req.file` from the staged
 * object; any other request goes to multer unchanged.
 */
export function stagedOr(multerMiddleware: RequestHandler, { store, userIdOf }: AdoptDeps): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!req.is('application/json') || body.stagedKey === undefined) return multerMiddleware(req, res, next);
    try {
      const fileStore = store();
      const key = body.stagedKey;
      if (!fileStore || !isStagedKeyFor(key, userIdOf(req))) return void res.status(400).json({ message: 'That upload can’t be used. Choose the file again.' });
      const found = await fileStore.get(key);
      if (!found) return void res.status(400).json({ message: 'That upload expired. Choose the file again.' });
      const filename = typeof body.filename === 'string' && body.filename ? body.filename : key.split('/').pop()!;
      // What multer leaves for a memory upload; the routes read name, type, size and bytes.
      req.file = {
        fieldname: 'file', originalname: filename, encoding: '7bit',
        mimetype: found.contentType || (typeof body.contentType === 'string' ? body.contentType : 'application/octet-stream'),
        size: found.body.length, buffer: found.body
      } as Express.Multer.File;
      void fileStore.remove(`s3:${key}`); // used once; never throws
      return next();
    } catch (err) {
      console.error('[staged-upload] could not read a staged file:', (err as Error)?.message || err);
      return void res.status(500).json({ message: 'The upload didn’t save. Try again.' });
    }
  };
}
