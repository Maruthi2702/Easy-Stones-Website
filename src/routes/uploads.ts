/**
 * POST /api/uploads/presign — a form POST that sends one file straight to S3 (src/services/stagedUploads.ts).
 * Staff only (`requireSalesPage`); the key and the size limit are decided here, never by the browser.
 * Answers 404 while staging is off, which the app takes as "send the file the usual way".
 */
import express from 'express';
import type { Request, RequestHandler, Router } from 'express';
import { PURPOSES, isPurpose, stagedKeyFor, stagingEnabled } from '../services/stagedUploads.ts';
import { presignS3Post } from '../services/s3Presign.ts';
import type { PresignCredentials } from '../services/s3Presign.ts';

type Deps = {
  authenticate: RequestHandler;
  requireSalesPage: RequestHandler;
  userIdOf?: (req: Request) => string;
  credentials?: () => Promise<PresignCredentials>;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
};

export default function createUploadsRouter({ authenticate, requireSalesPage, userIdOf = (req) => String((req as Request & { userId?: string }).userId ?? ''), credentials, env = process.env, now = () => new Date() }: Deps): Router {
  const router = express.Router();
  let provider = credentials;

  router.post('/presign', authenticate, requireSalesPage, express.json({ limit: '10kb' }), async (req, res) => {
    if (!stagingEnabled(env)) return res.status(404).json({ message: 'Not found.' });
    const { purpose, filename, size } = (req.body ?? {}) as Record<string, unknown>;
    if (!isPurpose(purpose)) return res.status(400).json({ message: 'Unknown upload.' });
    if (typeof filename !== 'string' || !filename.trim() || filename.length > 255) return res.status(400).json({ message: 'The file needs a name.' });
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes <= 0) return res.status(400).json({ message: 'The file is empty.' });
    const max = PURPOSES[purpose].maxBytes;
    if (bytes > max) return res.status(413).json({ message: `That file is too big (the limit is ${Math.round(max / 1024 / 1024)} MB).` });
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ message: 'Sign in again.' });
    try {
      provider ??= (await import('@aws-sdk/credential-provider-node')).defaultProvider() as () => Promise<PresignCredentials>;
      const key = stagedKeyFor(userId, filename, undefined, purpose);
      const post = presignS3Post({ bucket: env.FILES_BUCKET!, region: env.AWS_REGION || 'us-east-2', key, maxBytes: max, credentials: await provider(), now: now() });
      return res.json({ ...post, key, maxBytes: max });
    } catch (err) {
      console.error('[staged-upload] presign failed:', (err as Error)?.message || err);
      return res.status(503).json({ message: 'Uploads are busy. Try again.' });
    }
  });
  return router;
}
