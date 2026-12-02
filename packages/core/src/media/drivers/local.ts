import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { ValidationError } from '../../kernel/errors.js';
import { mimeTypeForPath } from '../mime.js';
import {
  encodeKeyForUrl,
  isValidStorageKey,
  type PutObjectInput,
  type StorageDriver,
  type StorageObject,
  type StoredObject,
} from '../storage.js';

/**
 * Stores media on the local filesystem; Captain serves it under `storage.publicPath`.
 * Writes are atomic (temp file + rename), so readers never observe a half-written file.
 */
export class LocalStorageDriver implements StorageDriver {
  readonly name = 'local';
  readonly capabilities = { transforms: false, servedByCaptain: true };
  readonly #root: string;
  readonly #publicUrl: string;

  constructor(options: { root: string; publicUrl: string }) {
    this.#root = resolve(options.root);
    this.#publicUrl = options.publicUrl.replace(/\/$/, '');
  }

  async put(input: PutObjectInput): Promise<StoredObject> {
    const path = this.#pathFor(input.key);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, input.body, { flag: 'wx' });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    return { key: input.key, url: this.url(input.key), size: input.body.byteLength };
  }

  async get(key: string): Promise<StorageObject | null> {
    if (!isValidStorageKey(key)) return null;
    const path = this.#pathFor(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return {
        body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>,
        contentType: mimeTypeForPath(path),
        size: info.size,
      };
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.#pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    if (!isValidStorageKey(key)) return false;
    try {
      return (await stat(this.#pathFor(key))).isFile();
    } catch {
      return false;
    }
  }

  url(key: string): string {
    return `${this.#publicUrl}/${encodeKeyForUrl(key)}`;
  }

  /** Resolves a key inside the root, rejecting anything that could escape it. */
  #pathFor(key: string): string {
    if (!isValidStorageKey(key)) throw new ValidationError(`Invalid storage key "${key}".`);
    const path = resolve(this.#root, key);
    if (!path.startsWith(this.#root + sep))
      throw new ValidationError(`Invalid storage key "${key}".`);
    return path;
  }
}
