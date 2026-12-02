import type { ResolvedStorageConfig } from '../config/types.js';
import { createCloudinaryDriver } from './drivers/cloudinary.js';
import { LocalStorageDriver } from './drivers/local.js';
import { createS3Driver } from './drivers/s3.js';
import type { StorageDriver } from './storage.js';

/** Builds the storage driver selected by `storage.driver` in cpt.config.ts. */
export async function createStorage(config: ResolvedStorageConfig): Promise<StorageDriver> {
  switch (config.driver) {
    case 'local':
      return new LocalStorageDriver({ root: config.root, publicUrl: config.publicUrl });
    case 's3':
      return createS3Driver({
        name: 's3',
        bucket: config.bucket,
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle: config.forcePathStyle,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        publicUrl: config.publicUrl,
        prefix: config.prefix,
        cacheControl: config.cacheControl,
      });
    case 'r2':
      return createS3Driver({
        name: 'r2',
        bucket: config.bucket,
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        forcePathStyle: true,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        publicUrl: config.publicUrl,
        prefix: config.prefix,
        cacheControl: config.cacheControl,
      });
    case 'cloudinary':
      return createCloudinaryDriver({
        cloudName: config.cloudName,
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        folder: config.folder,
      });
  }
}
