import { randomBytes } from 'crypto';
import { Writable } from 'stream';

/**
 * Minimal zero-dependency multipart/form-data encoder.
 *
 * Covers exactly the surface nklient uses: append(name, value, opts),
 * getHeaders() and pipe(dest). Output stays chunked (no Content-Length
 * is computed), exactly like the former form-data usage. Filenames are
 * sanitized against CRLF header injection.
 */
export interface MultipartAppendOptions {
  filename?: string;
}

interface MultipartPart {
  header: Buffer;
  content: Buffer | NodeJS.ReadableStream;
}

function isStream(value: any): value is NodeJS.ReadableStream {
  return !!value && typeof value === 'object' && typeof value.pipe === 'function';
}

function sanitizeFilename(filename: string): string {
  return String(filename).replace(/[\r\n"]/g, '');
}

export class MultipartBody {
  private readonly boundary: string;
  private readonly parts: MultipartPart[] = [];

  constructor() {
    this.boundary = randomBytes(16).toString('hex');
  }

  append(name: string, value: any, opts: MultipartAppendOptions = {}): void {
    const field = sanitizeFilename(name);
    if (isStream(value) || Buffer.isBuffer(value) || opts.filename !== undefined) {
      const filename = sanitizeFilename(opts.filename !== undefined ? opts.filename : field);
      this.parts.push({
        header: Buffer.from(
          `--${this.boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n'
        ),
        content: value
      });
      return;
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    this.parts.push({
      header: Buffer.from(
        `--${this.boundary}\r\nContent-Disposition: form-data; name="${field}"\r\n\r\n`
      ),
      content: Buffer.from(text === undefined ? '' : String(text))
    });
  }

  getHeaders(): Record<string, string> {
    return { 'content-type': `multipart/form-data; boundary=${this.boundary}` };
  }

  pipe(dest: Writable): Writable {
    this.pump(dest).catch((err: Error) => {
      dest.destroy(err);
    });
    return dest;
  }

  private writeChunk(dest: Writable, chunk: Buffer): Promise<void> {
    if (dest.write(chunk)) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      dest.once('drain', resolve);
      dest.once('error', reject);
    });
  }

  private pipeStream(dest: Writable, source: NodeJS.ReadableStream): Promise<void> {
    return new Promise((resolve, reject) => {
      source.on('data', (chunk: Buffer) => {
        const ok = dest.write(chunk);
        if (!ok) {
          (source as any).pause();
          dest.once('drain', () => (source as any).resume());
        }
      });
      source.on('end', () => {
        source.removeAllListeners();
        resolve();
      });
      source.on('error', (err: Error) => {
        source.removeAllListeners();
        reject(err);
      });
    });
  }

  private async pump(dest: Writable): Promise<void> {
    for (const part of this.parts) {
      await this.writeChunk(dest, part.header);
      if (isStream(part.content)) {
        await this.pipeStream(dest, part.content);
      } else {
        await this.writeChunk(dest, part.content);
      }
      await this.writeChunk(dest, Buffer.from('\r\n'));
    }
    dest.end(`--${this.boundary}--\r\n`);
  }
}
