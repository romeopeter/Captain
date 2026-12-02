import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BUILTIN_FIELD_TYPES,
  dateField,
  defineFieldType,
  FieldTypeRegistry,
  richTextField,
  sanitizeRichHtml,
  sanitizeRichJson,
  textField,
} from '../src/index.js';
import { compileFieldSet } from '../src/schema/compiler.js';

const ctx = (required = false) => ({
  mode: 'publish' as const,
  required,
  component: () => z.object({}),
});

describe('rich text sanitization', () => {
  it('keeps formatting and strips scripts, handlers and dangerous URLs', () => {
    const html = sanitizeRichHtml(
      '<h2 onclick="x()">Title</h2><p style="color:red">Hi <script>alert(1)</script><a href="javascript:alert(1)">x</a>' +
        '<a href="https://example.com" target="_blank">ok</a><img src="data:image/png;base64,AA" alt="a"><iframe src="https://evil"></iframe></p>',
    );
    expect(html).toBe(
      '<h2>Title</h2><p>Hi <a>x</a><a href="https://example.com" target="_blank" rel="noopener noreferrer">ok</a><img alt="a" /></p>',
    );
  });

  it('removes unsafe link targets from Tiptap JSON documents', () => {
    const doc = sanitizeRichJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'bad',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)', target: '_blank' } }],
            },
            { type: 'text', text: 'good', marks: [{ type: 'link', attrs: { href: '/docs' } }] },
          ],
        },
      ],
    });
    expect(doc.content?.[0]?.content?.[0]?.marks).toEqual([
      { type: 'link', attrs: { target: '_blank' } },
    ]);
    expect(doc.content?.[0]?.content?.[1]?.marks).toEqual([
      { type: 'link', attrs: { href: '/docs' } },
    ]);
  });

  it('treats empty rich text as missing when required', () => {
    const html = richTextField.value({ format: 'html' }, ctx(true));
    expect(html.safeParse('<p> </p>').success).toBe(false);
    expect(html.safeParse('<p><img src="https://x.test/a.png"></p>').success).toBe(true);
    const json = richTextField.value({ format: 'json' }, ctx(true));
    expect(json.safeParse({ type: 'doc', content: [] }).success).toBe(false);
    expect(json.safeParse({ type: 'paragraph' }).success).toBe(false);
  });
});

describe('scalar field types', () => {
  it('validates text formats and patterns', () => {
    expect(textField.value({ format: 'email' }, ctx()).safeParse('a@b.co').success).toBe(true);
    expect(textField.value({ format: 'url' }, ctx()).safeParse('javascript:alert(1)').success).toBe(
      false,
    );
    expect(textField.value({ format: 'slug' }, ctx()).safeParse('Not A Slug').success).toBe(false);
    expect(textField.value({ pattern: '^[A-Z]{3}$' }, ctx()).safeParse('ABC').success).toBe(true);
    expect(textField.value({}, ctx(true)).safeParse('').success).toBe(false);
    expect(
      textField.validateDefinition?.(
        { unique: true, maxLength: 5000 },
        { owner: 'type', hasComponent: () => true, hasType: () => true },
      ),
    ).toMatch(/maxLength/);
  });

  it('normalizes date-times to UTC and indexes dates', () => {
    const datetime = dateField.value({ mode: 'datetime' }, ctx());
    expect(datetime.parse('2026-05-01T10:00:00+02:00')).toBe('2026-05-01T08:00:00.000Z');
    expect(dateField.value({ mode: 'date' }, ctx()).safeParse('2026-02-30').success).toBe(false);
    expect(dateField.index?.extract('2026-05-01', { mode: 'date' })).toEqual(
      new Date('2026-05-01T00:00:00.000Z'),
    );
  });
});

describe('FieldTypeRegistry', () => {
  it('registers built-ins and rejects conflicting or malformed plugins', () => {
    const registry = new FieldTypeRegistry();
    for (const handler of BUILTIN_FIELD_TYPES) registry.register(handler, 'content');
    expect(() => registry.register(textField, 'other')).toThrow(/already registered by "content"/);
    expect(() =>
      registry.register(
        defineFieldType({
          type: 'Bad Type',
          label: '',
          description: '',
          options: z.object({}),
          value: () => z.string(),
        }),
        'x',
      ),
    ).toThrow(/Invalid field type/);
    expect(() =>
      registry.register(
        defineFieldType({
          type: 'odd',
          label: '',
          description: '',
          options: z.object({}),
          value: () => z.string(),
          supportsUnique: true,
        }),
        'x',
      ),
    ).toThrow(/declares no index/);
    expect(registry.referenceKinds()).toEqual(
      new Map([
        ['media', 'media.deleted'],
        ['entry', 'content.entry.deleted'],
      ]),
    );
  });

  it('marks fields of unregistered types as unavailable instead of failing', () => {
    const registry = new FieldTypeRegistry();
    registry.register(textField, 'content');
    const set = compileFieldSet(
      [
        { name: 'title', type: 'text', required: true },
        { name: 'product', type: 'product-picker' },
      ],
      registry,
    );
    expect(set.byName.get('title')?.handler).toBe(textField);
    expect(set.byName.get('title')?.required).toBe(true);
    expect(set.byName.get('product')?.handler).toBeUndefined();
  });
});
