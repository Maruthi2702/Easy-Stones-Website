/**
 * A ZIP written as it goes, files stored as they are (no compression: receipts are JPEG / PDF, already compressed), so a
 * ZIP of hundreds of MB never sits in memory — each chunk goes straight to `sink` (an S3 multipart upload,
 * src/services/s3MultipartSink.ts). Plain ZIP (no ZIP64): a part stays under 4 GB and 65,535 files, which
 * receiptAudit.ts's 500 MB parts keep well inside. Names are UTF-8 (flag bit 11), so "Café" stays "Café".
 *
 * Written here instead of adding a package to the Lambda bundle: storing files is the simple half of the format.
 */
import { crc32 } from 'node:zlib';

export type ZipSink = (chunk: Buffer) => Promise<void>;

const UTF8 = 0x0800;
const MAX_32 = 0xffffffff;

/** The date and time fields every ZIP reader shows (MS-DOS format, local time of the moment given). */
function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}

type Written = { name: Buffer; crc: number; size: number; offset: number; time: number; date: number };

export class ZipWriter {
  private offset = 0;
  private readonly written: Written[] = [];
  private closed = false;
  private readonly sink: ZipSink;
  private readonly now: () => Date;
  constructor(sink: ZipSink, now: () => Date = () => new Date()) {
    this.sink = sink;
    this.now = now;
  }

  get bytesWritten(): number { return this.offset; }
  get fileCount(): number { return this.written.length; }

  private async out(chunk: Buffer) {
    await this.sink(chunk);
    this.offset += chunk.length;
  }

  /** Adds one file. `path` uses "/" between folders. */
  async add(path: string, data: Buffer, modified: Date = this.now()): Promise<void> {
    if (this.closed) throw new Error('The ZIP is already finished.');
    const name = Buffer.from(path.replace(/^\/+/, ''), 'utf8');
    if (!name.length || name.length > 0xffff) throw new Error('A file in the ZIP needs a name.');
    if (data.length > MAX_32 || this.offset > MAX_32 || this.written.length >= 0xffff) throw new Error('The ZIP is too big for one part.');
    const crc = crc32(data);
    const { time, date } = dosTime(modified);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);             // version needed
    head.writeUInt16LE(UTF8, 6);           // flags
    head.writeUInt16LE(0, 8);              // stored
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);   // compressed size
    head.writeUInt32LE(data.length, 22);   // size
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);             // extra
    const at = this.offset;
    await this.out(Buffer.concat([head, name]));
    await this.out(data);
    this.written.push({ name, crc, size: data.length, offset: at, time, date });
  }

  /** Writes the directory at the end. Nothing may be added after. */
  async finish(): Promise<{ bytes: number; files: number }> {
    if (this.closed) throw new Error('The ZIP is already finished.');
    this.closed = true;
    const start = this.offset;
    const central: Buffer[] = [];
    for (const f of this.written) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(0x031e, 4);          // made by: Unix, 3.0
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(UTF8, 8);
      h.writeUInt16LE(0, 10);
      h.writeUInt16LE(f.time, 12);
      h.writeUInt16LE(f.date, 14);
      h.writeUInt32LE(f.crc, 16);
      h.writeUInt32LE(f.size, 20);
      h.writeUInt32LE(f.size, 24);
      h.writeUInt16LE(f.name.length, 28);
      h.writeUInt16LE(0, 30);              // extra
      h.writeUInt16LE(0, 32);              // comment
      h.writeUInt16LE(0, 34);              // disk
      h.writeUInt16LE(0, 36);              // internal attributes
      h.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a plain file, rw-r--r--
      h.writeUInt32LE(f.offset, 42);
      central.push(h, f.name);
    }
    const dir = Buffer.concat(central);
    await this.out(dir);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(this.written.length, 8);
    end.writeUInt16LE(this.written.length, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(start, 16);
    end.writeUInt16LE(0, 20);
    await this.out(end);
    return { bytes: this.offset, files: this.written.length };
  }
}
