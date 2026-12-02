/**
 * The storage port. Media code depends on this interface only; concrete adapters (local disk, S3,
 * Cloudflare R2, Cloudinary) are chosen by configuration at boot (Ports & Adapters / Strategy).
 */

export interface PutObjectInput {
  key: string;
  body: Uint8Array;
  contentType: string;
}

export interface StoredObject {
  /** The key the driver actually stored the object under (some drivers rewrite keys). */
  key: string;
  url: string;
  size: number;
}

export interface StorageObject {
  body: ReadableStream<Uint8Array>;
  contentType: string;
  size: number | undefined;
}

export interface ImageTransform {
  width?: number;
  height?: number;
  format?: 'webp' | 'avif' | 'jpeg' | 'png';
  quality?: number;
}

export interface StorageCapabilities {
  /** The driver can resize/re-encode images on the fly through URLs (no stored variants needed). */
  transforms: boolean;
  /** Objects are served by Captain itself (local disk) rather than by a remote origin/CDN. */
  servedByCaptain: boolean;
}

export interface StorageDriver {
  readonly name: string;
  readonly capabilities: StorageCapabilities;
  put(input: PutObjectInput): Promise<StoredObject>;
  get(key: string): Promise<StorageObject | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  url(key: string, transform?: ImageTransform): string;
}

/** Keys are relative, slash-separated, and free of traversal segments. */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/;

export function isValidStorageKey(key: string): boolean {
  if (key.length === 0 || key.length > 1024 || !KEY_PATTERN.test(key)) return false;
  return key.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function encodeKeyForUrl(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}
