import type { CptModule } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import contentModule, { type ContentSchemaService, type EntryService } from '../src/index.js';

export interface ContentHarness {
  t: TestCaptain;
  schema: ContentSchemaService;
  entries: EntryService;
  token: string;
}

/** Boots Captain with the content module (en + fr) and the reference schema below. */
export async function bootContent(
  options: { databaseUrl?: string; plugins?: CptModule[]; seed?: boolean } = {},
): Promise<ContentHarness> {
  const t = await createTestCaptain(
    {
      modules: { content: { defaultLocale: 'en', locales: ['en', 'fr'] } },
      plugins: options.plugins ?? [],
    },
    {
      moduleSources: { content: contentModule as unknown as CptModule },
      ...(options.databaseUrl ? { databaseUrl: options.databaseUrl } : {}),
    },
  );
  const schema = t.captain.ctx.services.resolve('content.schema');
  const entries = t.captain.ctx.services.resolve('content.entries');
  const harness = { t, schema, entries, token: await t.superAdminToken() };
  if (options.seed !== false) await seedSchema(schema);
  return harness;
}

export async function seedSchema(schema: ContentSchemaService): Promise<void> {
  await schema.createComponent({
    uid: 'shared.seo',
    displayName: 'SEO',
    fields: [
      { name: 'metaTitle', type: 'text', maxLength: 70 },
      { name: 'image', type: 'media', allowedTypes: ['image'] },
    ],
  });
  await schema.createType({
    apiId: 'author',
    pluralApiId: 'authors',
    displayName: 'Author',
    options: { draftAndPublish: false },
    fields: [
      { name: 'name', type: 'text', required: true, unique: true, maxLength: 100 },
      { name: 'bio', type: 'richtext', format: 'json' },
      { name: 'avatar', type: 'media' },
      { name: 'secret', type: 'text', private: true },
    ],
  });
  await schema.createComponent({
    uid: 'blocks.hero',
    displayName: 'Hero',
    fields: [
      { name: 'heading', type: 'text', required: true },
      { name: 'cover', type: 'media' },
      { name: 'seo', type: 'component', component: 'shared.seo' },
    ],
  });
  await schema.createComponent({
    uid: 'blocks.quote',
    displayName: 'Quote',
    fields: [
      { name: 'text', type: 'text', multiline: true },
      { name: 'author', type: 'relation', target: 'author' },
    ],
  });
  await schema.createType({
    apiId: 'article',
    pluralApiId: 'articles',
    displayName: 'Article',
    options: { draftAndPublish: true, localized: true },
    fields: [
      { name: 'title', type: 'text', required: true, maxLength: 200 },
      { name: 'slug', type: 'text', format: 'slug', unique: true, maxLength: 100 },
      { name: 'views', type: 'number', integer: true, min: 0 },
      { name: 'featured', type: 'boolean', default: false },
      { name: 'publishDate', type: 'date', mode: 'date' },
      { name: 'category', type: 'enumeration', values: ['news', 'guide'] },
      { name: 'body', type: 'richtext' },
      { name: 'author', type: 'relation', target: 'author' },
      { name: 'tags', type: 'json' },
      { name: 'seo', type: 'component', component: 'shared.seo' },
      { name: 'blocks', type: 'dynamiczone', components: ['blocks.hero', 'blocks.quote'] },
      { name: 'gallery', type: 'media', multiple: true, allowedTypes: ['image'] },
      { name: 'internalNotes', type: 'text', private: true },
    ],
  });
  await schema.createType({
    apiId: 'home-page',
    displayName: 'Home page',
    kind: 'single',
    fields: [{ name: 'headline', type: 'text', required: true }],
  });
  await schema.createType({
    apiId: 'memo',
    pluralApiId: 'memos',
    displayName: 'Internal memo',
    options: { draftAndPublish: false, public: false },
    fields: [{ name: 'subject', type: 'text' }],
  });
}

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Generates a real PNG so media references point at genuine library items. */
export async function pngBytes(width = 64, height = 48): Promise<Uint8Array> {
  const sharp = (await import('sharp')).default;
  const buffer = await sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();
  return new Uint8Array(buffer);
}
