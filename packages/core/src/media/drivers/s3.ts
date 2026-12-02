import { optionalImport } from '../../db/drivers/optional-import.js';
import { mimeTypeForPath } from '../mime.js';
import {
  encodeKeyForUrl,
  type PutObjectInput,
  type StorageDriver,
  type StorageObject,
  type StoredObject,
} from '../storage.js';

/** The slice of the AWS SDK client the driver uses; lets tests inject a fake. */
export interface S3ClientLike {
  send(command: object): Promise<unknown>;
}

export interface S3DriverOptions {
  /** Reported driver name (`s3` or `r2`). */
  name: 's3' | 'r2';
  bucket: string;
  region: string;
  endpoint?: string | undefined;
  forcePathStyle: boolean;
  accessKeyId?: string | undefined;
  secretAccessKey?: string | undefined;
  /** Public base URL (CDN, custom domain, r2.dev). Strongly recommended. */
  publicUrl?: string | undefined;
  /** Key prefix inside the bucket, e.g. `captain/`. */
  prefix: string;
  cacheControl: string;
}

type S3Sdk = typeof import('@aws-sdk/client-s3');

/**
 * Amazon S3 and any S3-compatible store (Cloudflare R2, MinIO, DigitalOcean Spaces, Backblaze B2).
 * R2 is this driver with `endpoint = https://<account>.r2.cloudflarestorage.com` and region `auto`.
 */
export async function createS3Driver(
  options: S3DriverOptions,
  client?: S3ClientLike,
): Promise<StorageDriver> {
  const sdk = await optionalImport(
    () => import('@aws-sdk/client-s3'),
    '@aws-sdk/client-s3',
    `storage.driver "${options.name}"`,
  );
  const s3 =
    client ??
    new sdk.S3Client({
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
      ...(options.accessKeyId !== undefined && options.secretAccessKey !== undefined
        ? {
            credentials: {
              accessKeyId: options.accessKeyId,
              secretAccessKey: options.secretAccessKey,
            },
          }
        : {}),
    });
  return new S3StorageDriver(sdk, s3, options);
}

class S3StorageDriver implements StorageDriver {
  readonly name: string;
  readonly capabilities = { transforms: false, servedByCaptain: false };
  readonly #sdk: S3Sdk;
  readonly #client: S3ClientLike;
  readonly #options: S3DriverOptions;

  constructor(sdk: S3Sdk, client: S3ClientLike, options: S3DriverOptions) {
    this.name = options.name;
    this.#sdk = sdk;
    this.#client = client;
    this.#options = options;
  }

  async put(input: PutObjectInput): Promise<StoredObject> {
    await this.#client.send(
      new this.#sdk.PutObjectCommand({
        Bucket: this.#options.bucket,
        Key: this.#objectKey(input.key),
        Body: input.body,
        ContentType: input.contentType,
        CacheControl: this.#options.cacheControl,
      }),
    );
    return { key: input.key, url: this.url(input.key), size: input.body.byteLength };
  }

  async get(key: string): Promise<StorageObject | null> {
    try {
      const output = (await this.#client.send(
        new this.#sdk.GetObjectCommand({ Bucket: this.#options.bucket, Key: this.#objectKey(key) }),
      )) as {
        Body?: { transformToWebStream(): ReadableStream<Uint8Array> };
        ContentType?: string;
        ContentLength?: number;
      };
      if (output.Body === undefined) return null;
      return {
        body: output.Body.transformToWebStream(),
        contentType: output.ContentType ?? mimeTypeForPath(key),
        size: output.ContentLength,
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.#client.send(
      new this.#sdk.DeleteObjectCommand({
        Bucket: this.#options.bucket,
        Key: this.#objectKey(key),
      }),
    );
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.#client.send(
        new this.#sdk.HeadObjectCommand({
          Bucket: this.#options.bucket,
          Key: this.#objectKey(key),
        }),
      );
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  }

  url(key: string): string {
    const path = encodeKeyForUrl(this.#objectKey(key));
    const { publicUrl, endpoint, bucket, region, forcePathStyle } = this.#options;
    if (publicUrl !== undefined) return `${publicUrl.replace(/\/$/, '')}/${path}`;
    if (endpoint !== undefined) {
      const base = new URL(endpoint);
      return forcePathStyle
        ? `${base.origin}/${bucket}/${path}`
        : `${base.protocol}//${bucket}.${base.host}/${path}`;
    }
    return `https://${bucket}.s3.${region}.amazonaws.com/${path}`;
  }

  #objectKey(key: string): string {
    return `${this.#options.prefix}${key}`;
  }
}

function isNotFound(error: unknown): boolean {
  const record = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return (
    record?.name === 'NoSuchKey' ||
    record?.name === 'NotFound' ||
    record?.$metadata?.httpStatusCode === 404
  );
}
