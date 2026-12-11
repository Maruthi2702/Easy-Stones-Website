/**
 * Writes one S3 object in pieces (a multipart upload), so a file of hundreds of MB is never held whole in memory:
 * `write` gathers bytes and sends a piece each time `pieceBytes` are waiting (S3's least is 5 MB, except the last),
 * `finish` sends the rest and completes it, `abort` throws away what was sent. Used by the audit ZIPs
 * (src/services/receiptAudit.ts).
 */
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, S3Client, UploadPartCommand
} from '@aws-sdk/client-s3';

export type S3Sender = Pick<S3Client, 'send'>;
export const PIECE_BYTES = 16 * 1024 * 1024;

export type MultipartTarget = {
  bucket: string;
  key: string;
  contentType: string;
  /** e.g. `attachment; filename="receipts-2026.zip"`, so a download keeps the name. */
  contentDisposition?: string;
};

export class S3MultipartSink {
  private uploadId = '';
  private waiting: Buffer[] = [];
  private waitingBytes = 0;
  private readonly done: { PartNumber: number; ETag: string }[] = [];
  private readonly s3: S3Sender;
  private readonly target: MultipartTarget;
  private readonly pieceBytes: number;
  constructor(s3: S3Sender, target: MultipartTarget, pieceBytes = PIECE_BYTES) {
    this.s3 = s3;
    this.target = target;
    this.pieceBytes = pieceBytes;
  }

  private async start() {
    if (this.uploadId) return;
    const out = await this.s3.send(new CreateMultipartUploadCommand({
      Bucket: this.target.bucket, Key: this.target.key, ContentType: this.target.contentType,
      ...(this.target.contentDisposition && { ContentDisposition: this.target.contentDisposition }),
      CacheControl: 'private, no-store'
    }));
    if (!out.UploadId) throw new Error('S3 did not start the upload.');
    this.uploadId = out.UploadId;
  }

  private async sendPiece(body: Buffer) {
    await this.start();
    const PartNumber = this.done.length + 1;
    const out = await this.s3.send(new UploadPartCommand({ Bucket: this.target.bucket, Key: this.target.key, UploadId: this.uploadId, PartNumber, Body: body }));
    if (!out.ETag) throw new Error('S3 did not take a piece of the upload.');
    this.done.push({ PartNumber, ETag: out.ETag });
  }

  /** Bytes to add; a full piece is sent before this answers. */
  async write(chunk: Buffer): Promise<void> {
    if (!chunk.length) return;
    this.waiting.push(chunk);
    this.waitingBytes += chunk.length;
    while (this.waitingBytes >= this.pieceBytes) {
      const all = Buffer.concat(this.waiting);
      await this.sendPiece(all.subarray(0, this.pieceBytes));
      const rest = all.subarray(this.pieceBytes);
      this.waiting = rest.length ? [Buffer.from(rest)] : [];
      this.waitingBytes = rest.length;
    }
  }

  async finish(): Promise<void> {
    if (this.waitingBytes || !this.done.length) await this.sendPiece(Buffer.concat(this.waiting));
    this.waiting = [];
    this.waitingBytes = 0;
    await this.s3.send(new CompleteMultipartUploadCommand({
      Bucket: this.target.bucket, Key: this.target.key, UploadId: this.uploadId, MultipartUpload: { Parts: this.done }
    }));
  }

  /** Never throws. */
  async abort(): Promise<void> {
    if (!this.uploadId) return;
    try {
      await this.s3.send(new AbortMultipartUploadCommand({ Bucket: this.target.bucket, Key: this.target.key, UploadId: this.uploadId }));
    } catch (err) {
      console.error('[s3] could not abort an upload:', (err as Error)?.message || err);
    }
  }
}
