import { ConflictError, NotFoundError, ValidationError } from '@cpt/core';
import { testDatabaseTargets } from '@cpt/core/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentSchema, type EntryDto } from '../src/index.js';
import { bootContent, type ContentHarness, pngBytes } from './helpers.js';

async function rejection(promise: Promise<unknown>): Promise<ValidationError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error('expected a ValidationError');
}

describe.each(testDatabaseTargets())('content entries on $name', (target) => {
  let h: ContentHarness;
  let cleanupDb: () => Promise<void>;
  let authorId: string;

  beforeAll(async () => {
    const database = await target.create();
    cleanupDb = database.cleanup;
    h = await bootContent({ databaseUrl: database.url });
    authorId = (await h.entries.create('author', { name: 'Ada Lovelace', secret: 'analytical' }))
      .id;
  });

  afterAll(async () => {
    await h.t.cleanup();
    await cleanupDb();
  });

  const drain = () => h.t.captain.ctx.events.drain();

  it('runs the draft -> publish -> modify -> discard -> unpublish lifecycle', async () => {
    const draft = await h.entries.create('article', { views: 1 });
    expect(draft).toMatchObject({
      status: 'draft',
      publicationState: 'draft',
      locale: 'en',
      title: null,
      featured: false,
    });
    await expect(h.entries.get('article', draft.id)).rejects.toBeInstanceOf(NotFoundError);

    const missing = await rejection(h.entries.publish('article', draft.id));
    expect(missing.issues?.map((i) => i.path)).toEqual(['title']);
    expect(missing.issues?.[0]?.message).toBe('This field is required.');

    await h.entries.update('article', draft.id, { title: 'Version 1', slug: 'lifecycle' });
    const published = await h.entries.publish('article', draft.id);
    expect(published).toMatchObject({ status: 'published', title: 'Version 1' });
    expect(
      (await h.entries.get('article', draft.id, { status: 'draft', authorized: true }))
        .publicationState,
    ).toBe('published');

    await h.entries.update('article', draft.id, { title: 'Version 2' });
    expect(
      (await h.entries.get('article', draft.id, { status: 'draft', authorized: true }))
        .publicationState,
    ).toBe('modified');
    expect((await h.entries.get('article', draft.id)).title).toBe('Version 1');

    const discarded = await h.entries.discardDraft('article', draft.id);
    expect(discarded).toMatchObject({ title: 'Version 1', publicationState: 'published' });

    const unpublished = await h.entries.unpublish('article', draft.id);
    expect(unpublished.publicationState).toBe('draft');
    await expect(h.entries.get('article', draft.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(h.entries.publish('author', authorId)).rejects.toBeInstanceOf(ConflictError);
  });

  it('stores one version per locale under one document id', async () => {
    const en = await h.entries.create('article', { title: 'Hello', slug: 'hello' });
    const fr = await h.entries.update(
      'article',
      en.id,
      { title: 'Bonjour', slug: 'hello' },
      { locale: 'fr' },
    );
    expect(fr).toMatchObject({ id: en.id, locale: 'fr', title: 'Bonjour' });
    expect(
      (await h.entries.get('article', en.id, { status: 'draft', authorized: true, locale: 'fr' }))
        .title,
    ).toBe('Bonjour');

    const versions = await h.entries.localizations('article', en.id);
    expect(versions.map((v) => `${v.locale}:${v.status}`)).toEqual(['en:draft', 'fr:draft']);

    await h.entries.delete('article', en.id, { locale: 'fr' });
    expect((await h.entries.localizations('article', en.id)).map((v) => v.locale)).toEqual(['en']);
    await expect(
      h.entries.create('article', { title: 'x' }, { locale: 'de' }),
    ).rejects.toBeInstanceOf(ValidationError);
    // Non-localized types ignore locales.
    expect((await h.entries.get('author', authorId, { locale: 'fr' })).locale).toBeNull();
  });

  describe('querying', () => {
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      const rows = [
        {
          key: 'a',
          title: 'Alpha release',
          views: 10,
          category: 'news',
          featured: true,
          publishDate: '2026-01-10',
        },
        {
          key: 'b',
          title: 'Beta guide',
          views: 50,
          category: 'guide',
          featured: false,
          publishDate: '2026-03-01',
        },
        { key: 'c', title: 'Gamma notes', views: 5, category: 'news', featured: false },
        {
          key: 'd',
          title: 'delta GUIDE',
          views: 100,
          category: 'guide',
          featured: true,
          publishDate: '2026-02-15',
        },
      ];
      for (const { key, ...data } of rows) {
        const created = await h.entries.create('article', {
          ...data,
          slug: `query-${key}`,
          author: key === 'a' ? authorId : null,
        });
        await h.entries.publish('article', created.id);
        ids[key] = created.id;
      }
    });

    const titles = async (options: Parameters<ContentHarness['entries']['list']>[1]) =>
      (await h.entries.list('article', options)).data
        .filter((e) => String(e.slug).startsWith('query-'))
        .map((e) => e.title);

    const titlesWith = async (query: Record<string, string>, sort?: string) => {
      const type = await h.schema.compiledType('article');
      const { parseFilters, parseSort } = await import('../src/index.js');
      return titles({
        filters: [
          ...parseFilters(query, type, { authorized: false }),
          ...parseFilters({ 'filter[slug][startsWith]': 'query-' }, type, { authorized: false }),
        ],
        sort: parseSort(sort, type, { authorized: false }),
      });
    };

    it('filters on numbers, enumerations, booleans and dates', async () => {
      expect(await titlesWith({ 'filter[views][gte]': '50' }, 'views:asc')).toEqual([
        'Beta guide',
        'delta GUIDE',
      ]);
      expect(await titlesWith({ 'filter[views][in]': '5,10' }, 'views:asc')).toEqual([
        'Gamma notes',
        'Alpha release',
      ]);
      expect(await titlesWith({ 'filter[category]': 'news' }, 'title:asc')).toEqual([
        'Alpha release',
        'Gamma notes',
      ]);
      expect(await titlesWith({ 'filter[featured][eq]': 'false' }, 'title:asc')).toEqual([
        'Beta guide',
        'Gamma notes',
      ]);
      expect(
        await titlesWith({ 'filter[publishDate][lt]': '2026-02-20' }, 'publishDate:asc'),
      ).toEqual(['Alpha release', 'delta GUIDE']);
      expect(await titlesWith({ 'filter[publishDate][null]': 'true' })).toEqual(['Gamma notes']);
      expect(await titlesWith({ 'filter[category][ne]': 'news' }, 'title:asc')).toEqual([
        'Beta guide',
        'delta GUIDE',
      ]);
    });

    it('matches text case-insensitively and filters by references and ids', async () => {
      expect(await titlesWith({ 'filter[title][contains]': 'guide' }, 'title:asc')).toEqual([
        'Beta guide',
        'delta GUIDE',
      ]);
      expect(await titlesWith({ 'filter[title][startsWith]': 'GAM' })).toEqual(['Gamma notes']);
      expect(await titlesWith({ 'filter[author]': authorId })).toEqual(['Alpha release']);
      expect(await titlesWith({ 'filter[author][null]': 'true' }, 'title:asc')).toEqual([
        'Beta guide',
        'Gamma notes',
        'delta GUIDE',
      ]);
      expect(await titlesWith({ 'filter[id][in]': `${ids.b},${ids.c}` }, 'title:asc')).toEqual([
        'Beta guide',
        'Gamma notes',
      ]);
    });

    it('sorts with NULLs last on both dialects', async () => {
      expect(await titlesWith({}, 'views:desc')).toEqual([
        'delta GUIDE',
        'Beta guide',
        'Alpha release',
        'Gamma notes',
      ]);
      expect(await titlesWith({}, 'publishDate:asc')).toEqual([
        'Alpha release',
        'delta GUIDE',
        'Beta guide',
        'Gamma notes',
      ]);
      expect(await titlesWith({}, 'publishDate:desc')).toEqual([
        'Beta guide',
        'delta GUIDE',
        'Alpha release',
        'Gamma notes',
      ]);
      expect(await titlesWith({}, 'category:asc,views:desc')).toEqual([
        'delta GUIDE',
        'Beta guide',
        'Alpha release',
        'Gamma notes',
      ]);
    });

    it('searches and paginates', async () => {
      const found = await h.entries.list('article', {
        q: 'GUIDE',
        pageSize: 1,
        page: 2,
        sort: [{ target: 'value', field: 'views', kind: 'number', direction: 'asc' }],
      });
      expect(found.meta.pagination).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
      expect(found.data.map((e) => e.title)).toEqual(['delta GUIDE']);
    });

    it('rejects unknown, unindexed and private filter fields', async () => {
      const type = await h.schema.compiledType('article');
      const { parseFilters } = await import('../src/index.js');
      expect(() => parseFilters({ 'filter[body]': 'x' }, type, { authorized: false })).toThrow(
        ValidationError,
      );
      expect(() =>
        parseFilters({ 'filter[internalNotes]': 'x' }, type, { authorized: false }),
      ).toThrow(ValidationError);
      expect(
        parseFilters({ 'filter[internalNotes]': 'x' }, type, { authorized: true }),
      ).toHaveLength(1);
      let unsupported: unknown;
      try {
        parseFilters({ 'filter[views][contains]': '1' }, type, { authorized: false });
      } catch (error) {
        unsupported = error;
      }
      expect((unsupported as ValidationError).issues?.[0]?.message).toMatch(/not supported/);
      expect(() => parseFilters({ 'filter[views]': 'ten' }, type, { authorized: false })).toThrow(
        ValidationError,
      );
    });
  });

  it('enforces unique values per locale and status', async () => {
    await h.entries.create('article', { title: 'One', slug: 'unique-slug' });
    const clash = await rejection(
      h.entries.create('article', { title: 'Two', slug: 'unique-slug' }),
    );
    expect(clash.issues).toEqual([
      { path: 'slug', message: 'This value is already used by another entry.' },
    ]);
    await expect(
      h.entries.create('article', { title: 'Trois', slug: 'unique-slug' }, { locale: 'fr' }),
    ).resolves.toBeDefined();
    await expect(h.entries.create('author', { name: 'Ada Lovelace' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('validates, populates and cleans up references (relations and media)', async () => {
    const image = await h.t.captain.ctx.media.upload({
      filename: 'cover.png',
      body: await pngBytes(),
      contentType: 'image/png',
    });
    const pdf = await h.t.captain.ctx.media.upload({
      filename: 'spec.pdf',
      body: new TextEncoder().encode('%PDF-1.7'),
      contentType: 'application/pdf',
    });
    const otherAuthor = await h.entries.create('author', { name: 'Grace Hopper' });

    const invalid = await rejection(
      h.entries.create('article', {
        title: 'Refs',
        gallery: [pdf.id],
        author: 'doc_01AAAAAAAAAAAAAAAAAAAAAAAA',
      }),
    );
    expect(invalid.issues?.map((i) => i.path).sort()).toEqual(['author', 'gallery']);

    const article = await h.entries.create('article', {
      title: 'References',
      author: authorId,
      gallery: [image.id],
      seo: { metaTitle: 'SEO', image: image.id },
      blocks: [{ __component: 'blocks.quote', text: 'Hi', author: otherAuthor.id }],
    });
    await h.entries.publish('article', article.id);

    const populated = await h.entries.get('article', article.id, { populate: { all: true } });
    expect(populated.author).toMatchObject({ id: authorId, name: 'Ada Lovelace' });
    expect(populated.author).not.toHaveProperty('secret');
    expect((populated.gallery as { url: string }[])[0]?.url).toContain('/uploads/');
    expect((populated.seo as { image: { id: string } }).image.id).toBe(image.id);
    expect((populated.blocks as { author: { name: string } }[])[0]?.author.name).toBe(
      'Grace Hopper',
    );

    const onlyAuthor = await h.entries.get('article', article.id, {
      populate: { all: false, fields: new Set(['author']) },
    });
    expect(onlyAuthor.gallery).toEqual([image.id]);

    await h.entries.delete('author', otherAuthor.id);
    await h.t.captain.ctx.media.delete(image.id);
    await drain();

    const cleaned = await h.entries.get('article', article.id, {
      status: 'draft',
      authorized: true,
    });
    expect(cleaned.gallery).toEqual([]);
    expect((cleaned.seo as { image: unknown }).image).toBeNull();
    expect((cleaned.blocks as { author: unknown }[])[0]?.author).toBeNull();
    expect(cleaned.publicationState).toBe('published');
    expect((await h.entries.get('article', article.id)).gallery).toEqual([]);
  });

  it('never loses concurrent partial updates of the same entry', async () => {
    // Each update reads the stored document and merges its fields in. Without a row lock, two
    // writers on separate PostgreSQL connections both read the old document and the second write
    // silently drops the first one's field (SQLite and PGlite serialize writers and hide this).
    const entry = await h.entries.create('article', { title: 'Concurrent', views: 0 });
    await Promise.all([
      h.entries.update('article', entry.id, { title: 'Renamed' }),
      h.entries.update('article', entry.id, { views: 7 }),
      h.entries.update('article', entry.id, { category: 'guide' }),
    ]);
    const stored = await h.entries.get('article', entry.id, { status: 'draft', authorized: true });
    expect(stored).toMatchObject({ title: 'Renamed', views: 7, category: 'guide' });
  });

  it('validates nested blocks and keeps their ids stable across edits', async () => {
    const invalid = await rejection(
      h.entries.create('article', { title: 'Blocks', blocks: [{ __component: 'blocks.unknown' }] }),
    );
    expect(invalid.issues?.[0]?.path).toBe('blocks.0.__component');

    const article = await h.entries.create('article', {
      title: 'Blocks',
      blocks: [
        { __component: 'blocks.hero', heading: 'Top' },
        { __component: 'blocks.quote', text: 'Middle' },
        { __component: 'blocks.hero' },
      ],
    });
    const blocks = article.blocks as { __id: string; __component: string }[];
    expect(blocks.every((block) => /^blk_/.test(block.__id))).toBe(true);

    const reordered = await h.entries.update('article', article.id, {
      blocks: [blocks[1], blocks[0], blocks[2]],
    });
    expect((reordered.blocks as { __id: string }[]).map((b) => b.__id)).toEqual([
      blocks[1]?.__id,
      blocks[0]?.__id,
      blocks[2]?.__id,
    ]);

    const publish = await rejection(h.entries.publish('article', article.id));
    expect(publish.issues?.map((i) => i.path)).toEqual(['blocks.2.heading']);
    await expect(h.entries.update('article', article.id, { nope: 1 })).rejects.toThrow(
      /unknown fields/,
    );
  });

  it('hides private fields and non-public types from anonymous readers', async () => {
    const article = await h.entries.create('article', {
      title: 'Private',
      internalNotes: 'staff only',
    });
    await h.entries.publish('article', article.id);
    expect(await h.entries.get('article', article.id)).not.toHaveProperty('internalNotes');
    expect((await h.entries.get('article', article.id, { authorized: true })).internalNotes).toBe(
      'staff only',
    );
    const memo = await h.entries.create('memo', { subject: 'Q4' });
    expect((await h.entries.get('memo', memo.id, { authorized: true })).subject).toBe('Q4');
  });

  it('serves single types as one document', async () => {
    const first = await h.entries.upsertSingle('home-page', { headline: 'Welcome' });
    const second = await h.entries.upsertSingle('home-page', { headline: 'Welcome back' });
    expect(second.id).toBe(first.id);
    await expect(h.entries.create('home-page', { headline: 'Again' })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await h.entries.publish('home-page', first.id);
    expect((await h.entries.getSingle('home-page')).headline).toBe('Welcome back');
  });

  it('evolves schemas without migrations', async () => {
    const author = await h.entries.create('author', {
      name: 'Evolving',
      bio: { type: 'doc', content: [] },
    });
    const definition = await h.schema.getType('author');
    await h.schema.updateType('author', {
      ...definition,
      fields: [
        ...definition.fields.filter((field) => field.name !== 'bio'),
        { name: 'twitter', type: 'text', maxLength: 50 },
      ],
    });
    const read = await h.entries.get('author', author.id);
    expect(read).not.toHaveProperty('bio');
    expect(read.twitter).toBeNull();
    expect((await h.schema.getType('author')).version).toBe(definition.version + 1);

    // A field whose type is no longer registered becomes unavailable: hidden, but preserved.
    const { types, entries } = h.t.captain.ctx.db.schema(contentSchema);
    const db = h.t.captain.ctx.db.current;
    const [row] = await db.select().from(types).where(eq(types.apiId, 'author'));
    await db
      .update(types)
      .set({ fields: [...(row?.fields ?? []), { name: 'mood', type: 'mood-picker' }] })
      .where(eq(types.apiId, 'author'));
    const [entryRow] = await db.select().from(entries).where(eq(entries.documentId, author.id));
    await db
      .update(entries)
      .set({ data: { ...entryRow?.data, mood: 'happy' } })
      .where(eq(entries.documentId, author.id));
    const { schemaState } = h.t.captain.ctx.db.schema(contentSchema);
    await db.update(schemaState).set({ revision: sql`${schemaState.revision} + 1` });

    const hidden: EntryDto = await h.entries.get('author', author.id);
    expect(hidden).not.toHaveProperty('mood');
    await h.entries.update('author', author.id, { twitter: '@evolving' });
    const [stored] = await db.select().from(entries).where(eq(entries.documentId, author.id));
    expect(stored?.data).toMatchObject({ mood: 'happy', twitter: '@evolving' });
  });

  it('guards type deletion', async () => {
    await expect(h.schema.deleteType('author', { purge: true })).rejects.toThrow(
      /have relations to "author"/,
    );
    await expect(h.schema.deleteType('memo')).rejects.toThrow(/purge=true/);
    await h.schema.deleteType('memo', { purge: true });
    await expect(h.entries.list('memo')).rejects.toBeInstanceOf(NotFoundError);
  });
});
