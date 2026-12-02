import type { ContentSchemaResponse } from './types.js';

/** The subset of JSON Schema (draft 2020-12) that Captain's content schemas use. */
interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema | JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  enum?: unknown[];
  const?: unknown;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  description?: string;
}

export interface GenerateOptions {
  /** Comment written at the top of the file. */
  banner?: string;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** `home-page` -> `HomePage`, `product-story` -> `ProductStory`. */
export function typeName(apiId: string): string {
  const name = apiId
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return /^[0-9]/.test(name) ? `T${name}` : name || 'Content';
}

function key(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/** Deduplicated union members; `unknown` absorbs everything else. */
function members(parts: string[]): string[] {
  const unique = [...new Set(parts)];
  return unique.includes('unknown') ? ['unknown'] : unique;
}

function join(parts: string[]): string {
  return parts.length === 0 ? 'never' : parts.join(' | ');
}

class Renderer {
  readonly #root: string;
  readonly #defs: Map<string, string>;

  constructor(root: string, defs: Map<string, string>) {
    this.#root = root;
    this.#defs = defs;
  }

  render(schema: JsonSchema | boolean | undefined, indent: string): string {
    return join(this.#members(schema, indent));
  }

  /**
   * The members of the union a schema describes. Nested unions are flattened, so parentheses are
   * only needed around a union inside an intersection.
   */
  #members(schema: JsonSchema | boolean | undefined, indent: string): string[] {
    if (schema === undefined || schema === true) return ['unknown'];
    if (schema === false) return [];
    if (schema.$ref !== undefined) {
      if (schema.$ref === '#') return [this.#root];
      const name = schema.$ref.startsWith('#/$defs/')
        ? this.#defs.get(schema.$ref.slice('#/$defs/'.length))
        : undefined;
      return [name ?? 'unknown'];
    }
    if (schema.const !== undefined) return [JSON.stringify(schema.const)];
    if (schema.enum !== undefined)
      return members(schema.enum.map((value) => JSON.stringify(value)));
    const alternatives = schema.anyOf ?? schema.oneOf;
    if (alternatives !== undefined) {
      return members(alternatives.flatMap((item) => this.#members(item, indent)));
    }
    if (schema.allOf !== undefined) {
      const parts = schema.allOf.map((item) => {
        const inner = this.#members(item, indent);
        return inner.length > 1 ? `(${join(inner)})` : join(inner);
      });
      return [parts.join(' & ')];
    }
    const types = Array.isArray(schema.type)
      ? schema.type
      : schema.type === undefined
        ? []
        : [schema.type];
    if (types.length === 0)
      return schema.properties === undefined ? ['unknown'] : [this.#object(schema, indent)];
    return members(types.map((type) => this.#typed(type, schema, indent)));
  }

  /** An object whose keys are always present (top level of an entry: missing fields read as null). */
  entry(schema: JsonSchema, indent: string): string {
    return this.#object(schema, indent, true);
  }

  #typed(type: string, schema: JsonSchema, indent: string): string {
    switch (type) {
      case 'string':
        return 'string';
      case 'integer':
      case 'number':
        return 'number';
      case 'boolean':
        return 'boolean';
      case 'null':
        return 'null';
      case 'array':
        return Array.isArray(schema.items) || schema.items === undefined
          ? 'unknown[]'
          : `Array<${this.render(schema.items, indent)}>`;
      case 'object':
        return this.#object(schema, indent);
      default:
        return 'unknown';
    }
  }

  #object(schema: JsonSchema, indent: string, allPresent = false): string {
    const properties = Object.entries(schema.properties ?? {});
    const extra = schema.additionalProperties;
    const extraType =
      extra === undefined || extra === false
        ? undefined
        : this.render(extra === true ? undefined : extra, indent);
    // An index signature rather than `Record<>`: recursive aliases may not go through `Record`.
    if (properties.length === 0) {
      return extraType === undefined ? 'Record<string, never>' : `{ [key: string]: ${extraType} }`;
    }
    const required = new Set(schema.required ?? []);
    const inner = `${indent}  `;
    const lines = properties.map(([name, value]) => {
      const optional = !allPresent && !required.has(name);
      const doc = value.description === undefined ? '' : `${inner}/** ${value.description} */\n`;
      return `${doc}${inner}${key(name)}${optional ? '?' : ''}: ${this.render(value, inner)};`;
    });
    if (extraType !== undefined) lines.push(`${inner}[key: string]: unknown;`);
    return `{\n${lines.join('\n')}\n${indent}}`;
  }
}

/**
 * Generates TypeScript types from `GET /api/content/_schema`: one interface per content type, plus a
 * `ContentTypes` map keyed by route segment, for `createClient<ContentTypes>()`.
 *
 * Top-level fields are always present in API responses (`null` when empty), so every key is
 * required and non-required fields are typed `T | null`. Nested component fields keep their
 * optionality. Relations and media are typed as their ids, which is what responses contain unless
 * `populate` is used.
 */
export function generateContentTypes(
  response: ContentSchemaResponse,
  options: GenerateOptions = {},
): string {
  const banner =
    options.banner ?? 'Generated by @cpt/sdk from GET /api/content/_schema. Do not edit by hand.';
  const sections: string[] = [`// ${banner}`, '/* eslint-disable */', ''];
  const routes: Array<[string, string]> = [];

  for (const type of [...response.types].sort((a, b) => a.apiId.localeCompare(b.apiId))) {
    const name = typeName(type.apiId);
    const schema = (type.schema ?? {}) as JsonSchema;
    const defs = new Map<string, string>();
    Object.keys(schema.$defs ?? {}).forEach((def, index) => {
      defs.set(def, `${name}Def${index}`);
    });
    const renderer = new Renderer(name, defs);

    sections.push(
      `/** ${type.displayName} (${type.kind}${type.localized ? ', localized' : ''}${type.draftAndPublish ? ', draft & publish' : ''}). */`,
    );
    sections.push(`export interface ${name} ${renderer.entry(schema, '')}`, '');
    for (const [def, alias] of defs) {
      sections.push(`export type ${alias} = ${renderer.render(schema.$defs?.[def], '')};`, '');
    }
    routes.push([type.route.replace(/^\/api\/content\//, ''), name]);
  }

  sections.push('/** Content types by API route segment, for `createClient<ContentTypes>()`. */');
  sections.push('export interface ContentTypes {');
  for (const [route, name] of routes) sections.push(`  ${key(route)}: ${name};`);
  sections.push('}', '');
  return sections.join('\n');
}
