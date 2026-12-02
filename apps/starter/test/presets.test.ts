import { describe, expect, it } from 'vitest';
import { EnvError, infrastructureFromEnv, storageFromEnv } from '../presets/env.ts';
import { configFromEnv, PRESET_NAMES } from '../presets/index.ts';

describe('presets from the environment', () => {
  it('defaults to the full 2cMS with manual payments', () => {
    const config = configFromEnv({});
    expect(config.modules).toMatchObject({
      content: { defaultLocale: 'en' },
      commerce: { currencies: ['NGN', 'USD', 'GBP'] },
    });
    expect(config.plugins?.map((plugin) => plugin.name)).toEqual(['payment-manual']);
    expect(PRESET_NAMES).toEqual(['cms-only', 'commerce-only', 'full-2cms']);
  });

  it('selects presets and applies module switches', () => {
    expect(configFromEnv({ CPT_PRESET: 'cms-only' }).modules).toMatchObject({
      content: { defaultLocale: 'en' },
      commerce: false,
    });
    expect(configFromEnv({ CPT_PRESET: 'commerce-only' }).modules).toMatchObject({
      content: false,
      commerce: { currencies: ['NGN', 'USD', 'GBP'] },
    });
    expect(
      configFromEnv({ CPT_PRESET: 'full-2cms', CPT_COMMERCE: 'false' }).modules?.commerce,
    ).toBe(false);
    expect(
      configFromEnv({ CPT_PRESET: 'cms-only', CPT_COMMERCE: 'true', CPT_CURRENCIES: 'usd' }).modules
        ?.commerce,
    ).toEqual({ currencies: ['USD'] });
    expect(
      configFromEnv({ CPT_LOCALES: 'fr,en', CPT_DEFAULT_LOCALE: 'en' }).modules?.content,
    ).toEqual({ defaultLocale: 'en', locales: ['fr', 'en'] });
    expect(configFromEnv({ PAYSTACK_SECRET_KEY: 'sk_test_x' }).plugins?.map((p) => p.name)).toEqual(
      ['payment-manual', 'payment-paystack'],
    );
    expect(() => configFromEnv({ CPT_PRESET: 'shop' })).toThrow(/CPT_PRESET must be one of/);
    expect(() => configFromEnv({ CPT_CONTENT: 'maybe' })).toThrow(
      /CPT_CONTENT must be true or false/,
    );
  });

  it('maps deployment infrastructure', () => {
    expect(infrastructureFromEnv({})).toEqual({
      server: { cors: { origins: '*' } },
      events: { driver: 'memory' },
      storage: { driver: 'local', root: 'uploads' },
    });
    expect(
      infrastructureFromEnv({
        CPT_EVENTS: 'bullmq',
        CPT_CORS_ORIGINS: 'https://shop.example, https://admin.example',
      }),
    ).toMatchObject({
      events: { driver: 'bullmq' },
      server: { cors: { origins: ['https://shop.example', 'https://admin.example'] } },
    });
    expect(
      storageFromEnv({
        CPT_STORAGE: 's3',
        S3_BUCKET: 'media',
        S3_ENDPOINT: 'https://minio.local',
        S3_FORCE_PATH_STYLE: 'true',
        S3_ACCESS_KEY_ID: 'a',
        S3_SECRET_ACCESS_KEY: 'b',
      }),
    ).toMatchObject({
      driver: 's3',
      bucket: 'media',
      region: 'us-east-1',
      endpoint: 'https://minio.local',
      forcePathStyle: true,
    });
    expect(
      storageFromEnv({ CPT_STORAGE: 'cloudinary', CLOUDINARY_URL: 'cloudinary://key:secret@demo' }),
    ).toMatchObject({ cloudName: 'demo', apiKey: 'key', apiSecret: 'secret' });
  });

  it('reports every missing variable at once', () => {
    const error = (() => {
      try {
        storageFromEnv({ CPT_STORAGE: 'r2', R2_BUCKET: 'media' });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(EnvError);
    expect((error as Error).message).toContain(
      'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_URL',
    );
    expect(() => infrastructureFromEnv({ CPT_EVENTS: 'kafka' })).toThrow(/CPT_EVENTS/);
    expect(() => storageFromEnv({ CPT_STORAGE: 'ftp' })).toThrow(/CPT_STORAGE/);
  });
});
