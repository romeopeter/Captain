import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CloudinaryApiLike,
  createCloudinaryDriver,
  createS3Driver,
  LocalStorageDriver,
  type PublicMedia,
} from '../src/index.js';
import { isMimeTypeAllowed, sniffMimeType } from '../src/media/mime.js';
import { sanitizeFilename } from '../src/media/service.js';
import { createTempDir, createTestCaptain, type TestCaptain } from '../src/testing/index.js';
import { json, pngFixture } from './helpers.js';

describe('MIME detection', () => {
  it('identifies files by content, not by name', async () => {
    expect(sniffMimeType(await pngFixture(10, 10))).toBe('image/png');
    expect(sniffMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMimeType(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMimeType(new TextEncoder().encode('GIF89a....'))).toBe('image/gif');
    expect(sniffMimeType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffMimeType(new TextEncoder().encode('hello'))).toBeUndefined();
  });

  it('matches allowlists with wildcards', () => {
    expect(isMimeTypeAllowed('image/png', ['image/*'])).toBe(true);
    expect(isMimeTypeAllowed('image/svg+xml', ['image/png', 'image/jpeg'])).toBe(false);
  });

  it('sanitizes display filenames', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\Users\\me\\photo.png')).toBe('photo.png');
    expect(sanitizeFilename('\u0000')).toBe('upload');
  });
});

describe('LocalStorageDriver', () => {
  const dir = createTempDir();
  const driver = new LocalStorageDriver({
    root: dir.path,
    publicUrl: 'http://localhost:9000/uploads',
  });
  afterAll(() => dir.cleanup());

  it('stores, reads, and deletes objects atomically', async () => {
    const body = new TextEncoder().encode('hello');
    const stored = await driver.put({ key: '2026/12/file.txt', body, contentType: 'text/plain' });
    expect(stored).toEqual({
      key: '2026/12/file.txt',
      url: 'http://localhost:9000/uploads/2026/12/file.txt',
      size: 5,
    });
    const object = await driver.get('2026/12/file.txt');
    expect(object?.contentType).toBe('text/plain');
    expect(await new Response(object?.body).text()).toBe('hello');
    expect(await driver.exists('2026/12/file.txt')).toBe(true);
    await driver.delete('2026/12/file.txt');
    expect(await driver.exists('2026/12/file.txt')).toBe(false);
  });

  it('refuses keys that could escape the storage root', async () => {
    for (const key of ['../outside.txt', '/etc/passwd', 'a/../../b', 'a//b', '.hidden']) {
      await expect(
        driver.put({ key, body: new Uint8Array(1), contentType: 'text/plain' }),
      ).rejects.toThrow(/Invalid storage key/);
      expect(await driver.get(key)).toBeNull();
    }
  });
});

describe('S3 / R2 driver', () => {
  it('sends SDK commands and builds public URLs', async () => {
    const sent: object[] = [];
    const client = {
      async send(command: object) {
        sent.push(command);
        if (command instanceof GetObjectCommand)
          throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
        return {};
      },
    };
    const options = {
      name: 's3' as const,
      bucket: 'media',
      region: 'eu-west-1',
      forcePathStyle: false,
      prefix: 'cpt/',
      cacheControl: 'public',
    };
    const s3 = await createS3Driver(options, client);
    await s3.put({ key: '2026/a.png', body: new Uint8Array(3), contentType: 'image/png' });
    const put = sent[0] as PutObjectCommand;
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toMatchObject({
      Bucket: 'media',
      Key: 'cpt/2026/a.png',
      ContentType: 'image/png',
      CacheControl: 'public',
    });
    expect(await s3.get('2026/missing.png')).toBeNull();
    expect(s3.url('2026/a.png')).toBe('https://media.s3.eu-west-1.amazonaws.com/cpt/2026/a.png');

    const r2 = await createS3Driver(
      {
        ...options,
        name: 'r2',
        region: 'auto',
        endpoint: 'https://acct.r2.cloudflarestorage.com',
        forcePathStyle: true,
        publicUrl: 'https://cdn.example.com',
        prefix: '',
      },
      client,
    );
    expect(r2.name).toBe('r2');
    expect(r2.url('2026/a.png')).toBe('https://cdn.example.com/2026/a.png');
    const minio = await createS3Driver(
      { ...options, endpoint: 'http://localhost:9001', forcePathStyle: true, prefix: '' },
      client,
    );
    expect(minio.url('x.png')).toBe('http://localhost:9001/media/x.png');
  });
});

function fakeCloudinary() {
  const uploads: Record<string, unknown>[] = [];
  const api: CloudinaryApiLike = {
    uploader: {
      upload_stream(options, callback) {
        uploads.push(options);
        return {
          end(chunk: Uint8Array) {
            callback(undefined, {
              public_id: String(options.public_id),
              resource_type: String(options.resource_type),
              secure_url: `https://res.cloudinary.com/demo/${options.resource_type}/upload/${options.public_id}`,
              bytes: chunk.byteLength,
            });
          },
        };
      },
      async destroy() {
        return { result: 'ok' };
      },
    },
    api: {
      async resource() {
        return {};
      },
    },
    url(publicId, options) {
      const t = (options.transformation as Record<string, unknown>[] | undefined)?.[0];
      const parts = t === undefined ? '' : `w_${t.width},f_${t.fetch_format}/`;
      return `https://res.cloudinary.com/demo/${options.resource_type}/upload/${parts}${publicId}`;
    },
  };
  return { api, uploads };
}

describe('media library over HTTP (local storage + sharp)', () => {
  let t: TestCaptain;
  let token: string;

  beforeAll(async () => {
    t = await createTestCaptain({
      media: { breakpoints: [320, 768, 1280, 1920], maxUploadBytes: 5 * 1024 * 1024 },
    });
    token = await t.superAdminToken();
  });
  afterAll(() => t.cleanup());

  const upload = (
    body: Uint8Array,
    filename: string,
    type: string,
    extra: Record<string, string> = {},
  ) => {
    const form = new FormData();
    form.set('file', new File([body], filename, { type }));
    for (const [key, value] of Object.entries(extra)) form.set(key, value);
    return t.request('/admin/media', { method: 'POST', token, body: form });
  };

  it('uploads an image, renders responsive webp variants and serves the files', async () => {
    const response = await upload(await pngFixture(1600, 900), 'hero banner.png', 'image/png', {
      alt: 'Hero',
    });
    expect(response.status).toBe(201);
    const media = await json<PublicMedia>(response);
    expect(media).toMatchObject({
      mimeType: 'image/png',
      width: 1600,
      height: 900,
      alt: 'Hero',
      driver: 'local',
    });
    expect(media.variants.map((v) => v.name)).toEqual([
      'w320.webp',
      'w768.webp',
      'w1280.webp',
      'original.webp',
    ]);
    expect(media.variants[0]).toMatchObject({ width: 320, height: 180, mimeType: 'image/webp' });
    for (const key of [media.key, ...media.variants.map((v) => v.key)]) {
      expect(existsSync(join(t.root, 'uploads', key))).toBe(true);
    }

    const served = await t.request(new URL(media.url).pathname);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.headers.get('cache-control')).toContain('immutable');
    expect((await t.request('/uploads/../package.json')).status).toBe(404);
  });

  it('lists, filters, edits and deletes media', async () => {
    const pdf = await json<PublicMedia>(
      await upload(new TextEncoder().encode('%PDF-1.7 test'), 'spec.pdf', 'application/pdf'),
    );
    expect(pdf.variants).toEqual([]);

    const images = await json<{ items: PublicMedia[]; total: number }>(
      await t.request('/admin/media?kind=image', { token }),
    );
    expect(images.items.every((m) => m.mimeType.startsWith('image/'))).toBe(true);
    const search = await json<{ items: PublicMedia[] }>(
      await t.request('/admin/media?search=SPEC', { token }),
    );
    expect(search.items.map((m) => m.filename)).toEqual(['spec.pdf']);

    const patched = await t.request(`/admin/media/${pdf.id}`, {
      method: 'PATCH',
      token,
      json: { alt: 'Spec sheet' },
    });
    expect((await json<PublicMedia>(patched)).alt).toBe('Spec sheet');

    expect((await t.request(`/admin/media/${pdf.id}`, { method: 'DELETE', token })).status).toBe(
      204,
    );
    await t.captain.ctx.events.drain();
    expect(existsSync(join(t.root, 'uploads', pdf.key))).toBe(false);
    expect((await t.request(`/admin/media/${pdf.id}`, { token })).status).toBe(404);
  });

  it('rejects disallowed, empty and oversized uploads', async () => {
    const svg = await upload(
      new TextEncoder().encode('<svg onload="alert(1)"/>'),
      'x.svg',
      'image/svg+xml',
    );
    expect(svg.status).toBe(415);
    // A spoofed Content-Type does not help: the bytes are sniffed.
    const spoofed = await upload(new TextEncoder().encode('%PDF-1.7'), 'fake.png', 'image/png');
    expect((await json<PublicMedia>(spoofed)).mimeType).toBe('application/pdf');
    expect((await upload(new Uint8Array(0), 'empty.txt', 'text/plain')).status).toBe(400);
    expect(
      (await upload(new Uint8Array(6 * 1024 * 1024).fill(65), 'big.txt', 'text/plain')).status,
    ).toBe(413);
  });

  it('requires the file field', async () => {
    const form = new FormData();
    form.set('alt', 'nothing attached');
    const response = await t.request('/admin/media', { method: 'POST', token, body: form });
    expect(response.status).toBe(400);
  });
});

describe('media with a transforming CDN (Cloudinary)', () => {
  it('derives variant URLs instead of rendering and storing them', async () => {
    const { api, uploads } = fakeCloudinary();
    const storage = await createCloudinaryDriver(
      { cloudName: 'demo', apiKey: 'k', apiSecret: 's', folder: 'captain' },
      api,
    );
    const t = await createTestCaptain({ media: { breakpoints: [320, 768] } }, { storage });
    try {
      const media = await t.captain.ctx.media.upload({
        filename: 'p.png',
        body: await pngFixture(1000, 500),
        contentType: 'image/png',
      });
      expect(uploads).toHaveLength(1);
      expect(media.driver).toBe('cloudinary');
      expect(media.key).toMatch(/^image\/captain\/\d{4}\/\d{2}\/med_/);
      expect(media.variants.map((v) => v.url)).toEqual([
        expect.stringContaining('w_320,f_webp/'),
        expect.stringContaining('w_768,f_webp/'),
      ]);
      expect(media.variants.every((v) => v.size === null)).toBe(true);
    } finally {
      await t.cleanup();
    }
  });
});
