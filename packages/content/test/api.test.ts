import { defineModule } from '@cpt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineFieldType } from '../src/index.js';
import { bootContent, type ContentHarness, json } from './helpers.js';

/** A third-party field type, registered by a plugin exactly like Phase 4's product picker. */
const colorField = defineFieldType({
  type: 'color',
  label: 'Color',
  description: 'A hex color.',
  options: z.object({ default: z.string().optional() }),
  value: () => z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a hex color such as #ff8800.'),
  index: {
    kind: 'text',
    extract: (value) => (typeof value === 'string' ? value.toLowerCase() : null),
  },
});

const palettePlugin = defineModule({
  name: 'palette',
  dependsOn: ['content'],
  register(ctx) {
    ctx.services.resolve('content.fieldTypes').register(colorField, 'palette');
  },
});

type Problem = { status: number; code: string; issues?: { path: string; message: string }[] };

describe('content HTTP API', () => {
  let h: ContentHarness;
  let readerToken: string;
  let articleId: string;

  beforeAll(async () => {
    h = await bootContent({ plugins: [palettePlugin] });
    const { auth } = h.t.captain.ctx;
    const role = await auth.createRole({
      name: 'content-reader',
      permissions: ['content.entries.read', 'content.types.read'],
    });
    await auth.createUser({
      email: 'reader@example.com',
      password: 'reader password!',
      roleId: role.id,
    });
    readerToken = (await auth.login('reader@example.com', 'reader password!')).token.token;

    const created = await json<{ data: { id: string } }>(
      await h.t.request('/api/content/articles', {
        method: 'POST',
        token: h.token,
        json: { data: { title: 'Hello world', slug: 'hello-world', internalNotes: 'staff' } },
      }),
    );
    articleId = created.data.id;
  });
  afterAll(() => h.t.cleanup());

  it('keeps drafts and non-public types behind authentication', async () => {
    expect((await h.t.request(`/api/content/articles/${articleId}`)).status).toBe(404);
    expect((await h.t.request(`/api/content/articles/${articleId}?status=draft`)).status).toBe(401);
    const draft = await h.t.request(`/api/content/articles/${articleId}?status=draft`, {
      token: readerToken,
    });
    expect(draft.status).toBe(200);
    expect((await json<{ data: { internalNotes: string } }>(draft)).data.internalNotes).toBe(
      'staff',
    );
    expect((await h.t.request('/api/content/memos')).status).toBe(401);
    expect((await h.t.request('/api/content/memos', { token: readerToken })).status).toBe(200);
  });

  it('requires write and publish permissions for changes', async () => {
    const anonymous = await h.t.request('/api/content/articles', {
      method: 'POST',
      json: { data: { title: 'x' } },
    });
    expect(anonymous.status).toBe(401);
    const reader = await h.t.request('/api/content/articles', {
      method: 'POST',
      token: readerToken,
      json: { data: { title: 'x' } },
    });
    expect(reader.status).toBe(403);
    const publish = await h.t.request(`/api/content/articles/${articleId}/publish`, {
      method: 'POST',
      token: readerToken,
    });
    expect(publish.status).toBe(403);
  });

  it('publishes and serves public content anonymously', async () => {
    const published = await h.t.request(`/api/content/articles/${articleId}/publish`, {
      method: 'POST',
      token: h.token,
    });
    expect(published.status).toBe(200);
    const list = await json<{
      data: Record<string, unknown>[];
      meta: { pagination: { total: number } };
    }>(await h.t.request('/api/content/articles?filter[title][contains]=WORLD&sort=title:asc'));
    expect(list.meta.pagination.total).toBe(1);
    expect(list.data[0]).toMatchObject({
      id: articleId,
      title: 'Hello world',
      status: 'published',
    });
    expect(list.data[0]).not.toHaveProperty('internalNotes');
    const fr = await json<{ data: unknown[] }>(
      await h.t.request('/api/content/articles?locale=fr'),
    );
    expect(fr.data).toEqual([]);
  });

  it('handles single types at their singular route', async () => {
    const saved = await h.t.request('/api/content/home-page', {
      method: 'PUT',
      token: h.token,
      json: { data: { headline: 'Hi' } },
    });
    expect(saved.status).toBe(200);
    expect(
      (await h.t.request('/api/content/home-page/publish', { method: 'POST', token: h.token }))
        .status,
    ).toBe(200);
    expect(
      (await json<{ data: { headline: string } }>(await h.t.request('/api/content/home-page'))).data
        .headline,
    ).toBe('Hi');
    expect(
      (
        await h.t.request('/api/content/articles', {
          method: 'PUT',
          token: h.token,
          json: { data: {} },
        })
      ).status,
    ).toBe(405);
  });

  it('reports bad requests as problems with paths', async () => {
    const unknown = await h.t.request('/api/content/nothing-here');
    expect(unknown.status).toBe(404);
    const badFilter = await json<Problem>(
      await h.t.request('/api/content/articles?filter[body]=x&filter[views][gte]=ten'),
    );
    expect(badFilter.status).toBe(400);
    expect(badFilter.issues?.map((i) => i.path)).toEqual(['filter.body', 'filter.views']);
    const badSort = await h.t.request('/api/content/articles?sort=body:asc');
    expect(badSort.status).toBe(400);
    const badData = await json<Problem>(
      await h.t.request('/api/content/articles', {
        method: 'POST',
        token: h.token,
        json: { data: { views: -1, category: 'blog' } },
      }),
    );
    expect(badData.issues?.map((i) => i.path).sort()).toEqual(['category', 'views']);
  });

  it('describes itself: locales, JSON Schemas and OpenAPI', async () => {
    expect(await json(await h.t.request('/api/content/_locales'))).toEqual({
      defaultLocale: 'en',
      locales: ['en', 'fr'],
    });
    const publicSchema = await json<{
      types: { apiId: string; route: string; schema: { properties: Record<string, unknown> } }[];
    }>(await h.t.request('/api/content/_schema'));
    expect(publicSchema.types.map((t) => t.apiId).sort()).toEqual([
      'article',
      'author',
      'home-page',
    ]);
    const article = publicSchema.types.find((t) => t.apiId === 'article');
    expect(article?.route).toBe('/api/content/articles');
    expect(Object.keys(article?.schema.properties ?? {})).toContain('blocks');
    const readerSchema = await json<{ types: unknown[] }>(
      await h.t.request('/api/content/_schema', { token: readerToken }),
    );
    expect(readerSchema.types).toHaveLength(4);

    const doc = await json<{ paths: Record<string, unknown> }>(await h.t.request('/openapi.json'));
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/content/{type}',
        '/api/content/{type}/{id}',
        '/admin/content/types',
      ]),
    );
  });

  it('lists built-in and plugin field types for the builder', async () => {
    const types = await json<{ type: string; owner: string; optionsSchema: { type: string } }[]>(
      await h.t.request('/admin/content/field-types', { token: h.token }),
    );
    expect(types.map((t) => t.type)).toEqual([
      'text',
      'richtext',
      'number',
      'boolean',
      'date',
      'enumeration',
      'json',
      'media',
      'relation',
      'component',
      'dynamiczone',
      'color',
    ]);
    expect(types.find((t) => t.type === 'color')).toMatchObject({
      owner: 'palette',
      optionsSchema: { type: 'object' },
    });
  });

  it('accepts plugin field types end to end', async () => {
    const created = await h.t.request('/admin/content/types', {
      method: 'POST',
      token: h.token,
      json: {
        apiId: 'swatch',
        pluralApiId: 'swatches',
        displayName: 'Swatch',
        options: { draftAndPublish: false },
        fields: [{ name: 'color', type: 'color', required: true }],
      },
    });
    expect(created.status).toBe(201);
    const bad = await h.t.request('/api/content/swatches', {
      method: 'POST',
      token: h.token,
      json: { data: { color: 'red' } },
    });
    expect((await json<Problem>(bad)).issues?.[0]?.message).toBe(
      'Use a hex color such as #ff8800.',
    );
    await h.t.request('/api/content/swatches', {
      method: 'POST',
      token: h.token,
      json: { data: { color: '#FF8800' } },
    });
    const filtered = await json<{ data: unknown[] }>(
      await h.t.request('/api/content/swatches?filter[color]=%23ff8800'),
    );
    expect(filtered.data).toHaveLength(1);
  });

  it('validates content-type definitions as a whole', async () => {
    const post = (body: unknown) =>
      h.t.request('/admin/content/types', { method: 'POST', token: h.token, json: body });
    const issuesOf = async (body: unknown) =>
      ((await json<Problem>(await post(body))).issues ?? []).map((i) => `${i.path}: ${i.message}`);

    expect(
      await issuesOf({
        apiId: 'x1',
        pluralApiId: 'x1s',
        displayName: 'X',
        fields: [{ name: 'id', type: 'text' }],
      }),
    ).toEqual(['fields.0.name: This field name is reserved.']);
    expect(
      await issuesOf({
        apiId: 'x2',
        pluralApiId: 'x2s',
        displayName: 'X',
        fields: [
          { name: 'a', type: 'relation', target: 'ghost' },
          { name: 'b', type: 'component', component: 'shared.ghost' },
          { name: 'c', type: 'nope' },
          { name: 'd', type: 'text', maxLenght: 5 },
          { name: 'e', type: 'richtext', unique: true },
          { name: 'a', type: 'text' },
        ],
      }),
    ).toEqual([
      'fields.0: Content type "ghost" does not exist.',
      'fields.1: Component "shared.ghost" does not exist.',
      'fields.2.type: Unknown field type "nope".',
      'fields.3: Unrecognized key: "maxLenght"',
      'fields.4: Unrecognized key: "unique"',
      'fields.5.name: Duplicate field name "a".',
    ]);
    expect(
      await issuesOf({ apiId: 'x3', pluralApiId: 'articles', displayName: 'X', fields: [] }),
    ).toEqual(['pluralApiId: "articles" is already used by content type "article".']);
    expect(
      (await post({ apiId: 'article', pluralApiId: 'articles2', displayName: 'Dup', fields: [] }))
        .status,
    ).toBe(409);
  });

  it('validates components: nesting rules and cycles', async () => {
    const post = (body: unknown) =>
      h.t.request('/admin/content/components', { method: 'POST', token: h.token, json: body });
    const zone = await json<Problem>(
      await post({
        uid: 'blocks.grid',
        displayName: 'Grid',
        fields: [{ name: 'items', type: 'dynamiczone', components: ['blocks.hero'] }],
      }),
    );
    expect(zone.issues?.map((i) => i.message)).toContain(
      '"dynamiczone" fields are only allowed at the top level of a content type.',
    );

    await post({ uid: 'layout.a', displayName: 'A', fields: [{ name: 'title', type: 'text' }] });
    await post({
      uid: 'layout.b',
      displayName: 'B',
      fields: [{ name: 'a', type: 'component', component: 'layout.a' }],
    });
    const cycle = await h.t.request('/admin/content/components/layout.a', {
      method: 'PUT',
      token: h.token,
      json: {
        uid: 'layout.a',
        displayName: 'A',
        fields: [{ name: 'b', type: 'component', component: 'layout.b' }],
      },
    });
    expect(cycle.status).toBe(400);
    expect((await json<Problem>(cycle)).issues?.[0]?.message).toBe(
      'Components cannot contain themselves: layout.a -> layout.b -> layout.a.',
    );
    expect(
      (
        await h.t.request('/admin/content/components/blocks.hero', {
          method: 'DELETE',
          token: h.token,
        })
      ).status,
    ).toBe(409);
  });

  it('round-trips definitions through GET and PUT, and protects module-owned types', async () => {
    const definition = await json<Record<string, unknown>>(
      await h.t.request('/admin/content/types/author', { token: h.token }),
    );
    const put = await h.t.request('/admin/content/types/author', {
      method: 'PUT',
      token: h.token,
      json: definition,
    });
    expect(put.status).toBe(200);

    const story = {
      apiId: 'product-story',
      pluralApiId: 'product-stories',
      displayName: 'Product story',
      fields: [{ name: 'headline', type: 'text' }],
    };
    const first = await h.schema.ensureType(story, 'bridge-2cms');
    expect(first.owner).toBe('bridge-2cms');
    expect((await h.schema.ensureType(story, 'bridge-2cms')).version).toBe(first.version);
    const changed = await h.schema.ensureType(
      { ...story, fields: [...story.fields, { name: 'lede', type: 'text' }] },
      'bridge-2cms',
    );
    expect(changed.version).toBe(first.version + 1);
    const admin = await h.t.request('/admin/content/types/product-story', {
      method: 'PUT',
      token: h.token,
      json: story,
    });
    expect(admin.status).toBe(409);
    await expect(h.schema.ensureType(story, 'someone-else')).rejects.toThrow(/not owned/);
  });
});
