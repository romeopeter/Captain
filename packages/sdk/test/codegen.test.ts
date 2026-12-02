import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateContentTypes, typeName } from '../src/index.js';
import { ADMIN, bootStack, type Stack } from './helpers.js';

const GOLDEN = fileURLToPath(new URL('./fixtures/content-types.generated.ts', import.meta.url));

describe('generateContentTypes', () => {
  let stack: Stack;

  beforeAll(async () => {
    stack = await bootStack();
  });
  afterAll(() => stack.cleanup());

  it('matches the golden file (UPDATE_GOLDEN=1 rewrites it; it is typechecked with the tests)', async () => {
    const cpt = stack.client();
    await cpt.auth.login(ADMIN.email, ADMIN.password);
    const source = generateContentTypes(await cpt.content.schema());
    if (process.env.UPDATE_GOLDEN === '1') writeFileSync(GOLDEN, source);
    expect(source).toBe(readFileSync(GOLDEN, 'utf8'));
  });

  it('only sees public types without a token', async () => {
    const schema = await stack.client().content.schema();
    expect(schema.types.map((type) => type.apiId).sort()).toEqual([
      'article',
      'author',
      'home-page',
      'product-story',
    ]);
    expect(generateContentTypes(schema)).not.toContain('interface Memo');
  });

  it('names types and quotes keys safely', () => {
    expect(['home-page', 'product_story', '404-page', 'a'].map(typeName)).toEqual([
      'HomePage',
      'ProductStory',
      'T404Page',
      'A',
    ]);
    const source = generateContentTypes({
      types: [
        {
          apiId: 'tree',
          kind: 'collection',
          route: '/api/content/trees',
          displayName: 'Tree',
          localized: false,
          draftAndPublish: false,
          schema: {
            type: 'object',
            properties: {
              'odd-key': { type: ['string', 'null'] },
              parent: { anyOf: [{ $ref: '#' }, { type: 'null' }] },
              sizes: { type: 'array', items: { enum: ['s', 'm', 1] } },
              meta: { type: 'object', additionalProperties: { type: 'number' } },
              both: {
                allOf: [
                  { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
                  { $ref: '#/$defs/x' },
                ],
              },
              anything: {},
            },
            required: [],
            $defs: { x: { type: 'object', properties: { b: { const: 2 } } } },
          },
        },
      ],
    });
    expect(source).toContain('  "odd-key": string | null;');
    expect(source).toContain('  parent: Tree | null;');
    expect(source).toContain('  sizes: Array<"s" | "m" | 1>;');
    expect(source).toContain('  meta: { [key: string]: number };');
    expect(source).toContain('  both: {\n    a: string;\n  } & TreeDef0;');
    expect(source).toContain('  anything: unknown;');
    expect(source).toContain('export type TreeDef0 = {\n  b?: 2;\n};');
    expect(source).toContain('  trees: Tree;');
  });
});
