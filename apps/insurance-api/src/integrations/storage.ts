import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config';

/** Storage abstraction. LocalFsStorage = MOCK object storage (private dir, random keys, never served statically).
 *  An S3/MinIO adapter would implement the same interface (see docs/architecture). */
export interface ObjectStorage {
  put(data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
}

export class LocalFsStorage implements ObjectStorage {
  private dir() { return path.resolve(config.storageDir); }
  async put(data: Buffer) {
    const key = crypto.randomBytes(24).toString('hex'); // non-guessable
    await fs.mkdir(this.dir(), { recursive: true });
    await fs.writeFile(path.join(this.dir(), key), data, { mode: 0o600 });
    return key;
  }
  async get(key: string) {
    if (!/^[a-f0-9]{48}$/.test(key)) throw new Error('bad key');
    return fs.readFile(path.join(this.dir(), key));
  }
}
export const storage: ObjectStorage = new LocalFsStorage();

export const ALLOWED_TYPES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-',
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
  'text/plain': (b) => !b.includes(0),
};
