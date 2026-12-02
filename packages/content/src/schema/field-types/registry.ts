import { ModuleError } from '@cpt/core';
import { z } from 'zod';
import type { AnyFieldTypeHandler, FieldTypeHandler } from './types.js';

const TYPE_PATTERN = /^[a-z][a-z0-9-]*$/;

export interface FieldTypeInfo {
  type: string;
  label: string;
  description: string;
  owner: string;
  filterable: boolean;
  supportsUnique: boolean;
  topLevelOnly: boolean;
  referenceKind: string | null;
  /** JSON Schema of the type's options, so the Content-Type Builder can render option forms. */
  optionsSchema: unknown;
}

/**
 * Registry of field types. The content module registers the built-ins; other modules add their
 * own during `register()` (they boot after content because they declare `dependsOn: ['content']`):
 *
 * ```ts
 * ctx.services.resolve('content.fieldTypes').register(productPickerField, 'bridge-2cms');
 * ```
 */
export class FieldTypeRegistry {
  readonly #handlers = new Map<string, { handler: AnyFieldTypeHandler; owner: string }>();

  register<T>(handler: FieldTypeHandler<T>, owner: string): void {
    if (!TYPE_PATTERN.test(handler.type)) {
      throw new ModuleError(`Invalid field type "${handler.type}": use lowercase kebab-case.`);
    }
    const existing = this.#handlers.get(handler.type);
    if (existing !== undefined) {
      throw new ModuleError(
        `Field type "${handler.type}" is already registered by "${existing.owner}".`,
      );
    }
    if (!(handler.options instanceof z.ZodObject)) {
      throw new ModuleError(
        `Field type "${handler.type}" must declare its options as a z.object().`,
      );
    }
    if (handler.supportsUnique && handler.index === undefined) {
      throw new ModuleError(
        `Field type "${handler.type}" supports unique values but declares no index.`,
      );
    }
    this.#handlers.set(handler.type, { handler: handler as AnyFieldTypeHandler, owner });
  }

  get(type: string): AnyFieldTypeHandler | undefined {
    return this.#handlers.get(type)?.handler;
  }

  list(): FieldTypeInfo[] {
    return [...this.#handlers.values()].map(({ handler, owner }) => ({
      type: handler.type,
      label: handler.label,
      description: handler.description,
      owner,
      filterable: handler.index !== undefined,
      supportsUnique: handler.supportsUnique === true,
      topLevelOnly: handler.topLevelOnly === true,
      referenceKind: handler.references?.kind ?? null,
      optionsSchema: z.toJSONSchema(handler.options, { io: 'input', unrepresentable: 'any' }),
    }));
  }

  /** Reference kinds, with the event that signals a target's deletion. */
  referenceKinds(): Map<string, string | undefined> {
    const kinds = new Map<string, string | undefined>();
    for (const { handler } of this.#handlers.values()) {
      if (handler.references !== undefined)
        kinds.set(handler.references.kind, handler.references.deletedEvent);
    }
    return kinds;
  }
}
