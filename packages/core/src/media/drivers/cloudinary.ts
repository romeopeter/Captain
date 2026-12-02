import { optionalImport } from '../../db/drivers/optional-import.js';
import { mimeTypeForPath } from '../mime.js';
import type {
  ImageTransform,
  PutObjectInput,
  StorageDriver,
  StorageObject,
  StoredObject,
} from '../storage.js';

type ResourceType = 'image' | 'video' | 'raw';

interface UploadResult {
  public_id: string;
  resource_type: string;
  secure_url: string;
  bytes: number;
}

/** The slice of the Cloudinary SDK the driver uses; lets tests inject a fake. */
export interface CloudinaryApiLike {
  uploader: {
    upload_stream(
      options: Record<string, unknown>,
      callback: (error: unknown, result?: UploadResult) => void,
    ): { end(chunk: Uint8Array): void };
    destroy(publicId: string, options: Record<string, unknown>): Promise<unknown>;
  };
  api: { resource(publicId: string, options: Record<string, unknown>): Promise<unknown> };
  url(publicId: string, options: Record<string, unknown>): string;
}

export interface CloudinaryDriverOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

/**
 * Cloudinary: a media CDN that transforms images on the fly via URL parameters. Captain therefore
 * does *not* pre-render sharp variants for this driver (`capabilities.transforms`); it derives
 * variant URLs instead (`w_768,f_webp,q_auto`).
 *
 * Stored keys have the form `<resource_type>/<public_id>` because Cloudinary needs both to address
 * an asset.
 */
export async function createCloudinaryDriver(
  options: CloudinaryDriverOptions,
  api?: CloudinaryApiLike,
): Promise<StorageDriver> {
  if (api !== undefined) return new CloudinaryStorageDriver(api, options);
  const sdk = await optionalImport(
    () => import('cloudinary'),
    'cloudinary',
    'storage.driver "cloudinary"',
  );
  sdk.v2.config({
    cloud_name: options.cloudName,
    api_key: options.apiKey,
    api_secret: options.apiSecret,
    secure: true,
  });
  return new CloudinaryStorageDriver(sdk.v2 as unknown as CloudinaryApiLike, options);
}

class CloudinaryStorageDriver implements StorageDriver {
  readonly name = 'cloudinary';
  readonly capabilities = { transforms: true, servedByCaptain: false };
  readonly #api: CloudinaryApiLike;
  readonly #options: CloudinaryDriverOptions;

  constructor(api: CloudinaryApiLike, options: CloudinaryDriverOptions) {
    this.#api = api;
    this.#options = options;
  }

  async put(input: PutObjectInput): Promise<StoredObject> {
    const resourceType = resourceTypeFor(input.contentType);
    // Images and videos are addressed without extension (Cloudinary picks the format per request);
    // raw files keep theirs.
    const base = resourceType === 'raw' ? input.key : input.key.replace(/\.[^./]+$/, '');
    const publicId = `${this.#options.folder}/${base}`;
    const result = await new Promise<UploadResult>((resolve, reject) => {
      const stream = this.#api.uploader.upload_stream(
        {
          public_id: publicId,
          resource_type: resourceType,
          overwrite: false,
          unique_filename: false,
          use_filename: false,
        },
        (error, uploaded) => {
          if (error !== undefined && error !== null)
            reject(error instanceof Error ? error : new Error(JSON.stringify(error)));
          else if (uploaded === undefined)
            reject(new Error('Cloudinary returned no upload result.'));
          else resolve(uploaded);
        },
      );
      stream.end(input.body);
    });
    return {
      key: `${result.resource_type}/${result.public_id}`,
      url: result.secure_url,
      size: result.bytes,
    };
  }

  async get(key: string): Promise<StorageObject | null> {
    const response = await fetch(this.url(key));
    if (response.status === 404) return null;
    if (!response.ok || response.body === null)
      throw new Error(`Cloudinary responded ${response.status} for ${key}.`);
    const length = response.headers.get('content-length');
    return {
      body: response.body,
      contentType: response.headers.get('content-type') ?? mimeTypeForPath(key),
      size: length === null ? undefined : Number(length),
    };
  }

  async delete(key: string): Promise<void> {
    const { resourceType, publicId } = parseKey(key);
    await this.#api.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
  }

  async exists(key: string): Promise<boolean> {
    const { resourceType, publicId } = parseKey(key);
    try {
      await this.#api.api.resource(publicId, { resource_type: resourceType });
      return true;
    } catch (error) {
      const status = (error as { error?: { http_code?: unknown }; http_code?: unknown })?.error
        ?.http_code;
      if (status === 404 || (error as { http_code?: unknown })?.http_code === 404) return false;
      throw error;
    }
  }

  url(key: string, transform?: ImageTransform): string {
    const { resourceType, publicId } = parseKey(key);
    const transformation: Record<string, unknown> = {};
    if (transform !== undefined) {
      if (transform.width !== undefined) transformation.width = transform.width;
      if (transform.height !== undefined) transformation.height = transform.height;
      if (transform.width !== undefined || transform.height !== undefined)
        transformation.crop = 'limit';
      transformation.fetch_format = transform.format ?? 'auto';
      transformation.quality = transform.quality ?? 'auto';
    }
    return this.#api.url(publicId, {
      resource_type: resourceType,
      secure: true,
      ...(transform === undefined ? {} : { transformation: [transformation] }),
    });
  }
}

function resourceTypeFor(contentType: string): ResourceType {
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/') || contentType.startsWith('audio/')) return 'video';
  return 'raw';
}

function parseKey(key: string): { resourceType: ResourceType; publicId: string } {
  const slash = key.indexOf('/');
  const type = key.slice(0, slash);
  if (slash === -1 || (type !== 'image' && type !== 'video' && type !== 'raw')) {
    throw new Error(
      `Invalid Cloudinary storage key "${key}"; expected "<resource_type>/<public_id>".`,
    );
  }
  return { resourceType: type, publicId: key.slice(slash + 1) };
}
