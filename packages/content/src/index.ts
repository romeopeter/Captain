import { defineModule } from '@cpt/core';
import { contentSchema } from './db/schema.js';
import { EntryService } from './entries/service.js';
import { type ContentOptions, contentOptionsSchema } from './options.js';
import { CONTENT_MIGRATIONS } from './paths.js';
import { CONTENT_PERMISSIONS } from './permissions.js';
import { registerContentApiRoutes } from './routes/api-routes.js';
import { registerSchemaRoutes } from './routes/schema-routes.js';
import { BUILTIN_FIELD_TYPES } from './schema/field-types/builtins.js';
import { FieldTypeRegistry } from './schema/field-types/registry.js';
import { ContentSchemaService } from './schema/service.js';

/**
 * @cpt/content: the opt-in headless CMS engine.
 *
 * Enabled with `modules: { content: true }` (or an options object) in cpt.config.ts. When it is
 * disabled the kernel never imports this package: no tables, routes, permissions or admin UI.
 */
export const contentModule = defineModule<ContentOptions>({
  name: 'content',
  version: '0.1.0',
  description:
    'Headless CMS: dynamic content types, components and dynamic zones, localization and draft/publish.',
  options: contentOptionsSchema,
  migrations: CONTENT_MIGRATIONS,
  permissions: CONTENT_PERMISSIONS,
  admin: {
    navigation: [
      {
        id: 'content.manager',
        label: 'Content Manager',
        path: '/content',
        icon: 'file-text',
        group: 'main',
        order: 100,
        permission: 'content.entries.read',
      },
      {
        id: 'content.builder',
        label: 'Content-Type Builder',
        path: '/content/builder',
        icon: 'blocks',
        group: 'main',
        order: 110,
        permission: 'content.types.read',
      },
    ],
    slots: [
      {
        slot: 'dashboard.widgets',
        id: 'content.recent-entries',
        label: 'Recently edited content',
        order: 100,
        permission: 'content.entries.read',
      },
    ],
  },

  async register(ctx) {
    const tables = ctx.db.schema(contentSchema);
    const fieldTypes = new FieldTypeRegistry();
    for (const handler of BUILTIN_FIELD_TYPES) fieldTypes.register(handler, 'content');
    const schema = new ContentSchemaService({
      db: ctx.db,
      tables,
      events: ctx.events,
      fieldTypes,
      logger: ctx.logger,
    });
    await schema.init();
    const entries = new EntryService({
      db: ctx.db,
      tables,
      core: ctx.tables,
      schema,
      fieldTypes,
      events: ctx.events,
      options: ctx.module.options,
      logger: ctx.logger,
    });
    entries.listen(ctx.events);
    ctx.services.register('content.fieldTypes', fieldTypes, 'content');
    ctx.services.register('content.schema', schema, 'content');
    ctx.services.register('content.entries', entries, 'content');
  },

  routes(router, ctx) {
    const schema = ctx.services.resolve('content.schema');
    registerSchemaRoutes(router, schema, ctx.services.resolve('content.fieldTypes'));
    registerContentApiRoutes(router, schema, ctx.services.resolve('content.entries'));
  },
});

export default contentModule;

export type { ContentEntryEvent } from './augment.js';
export {
  type ComponentRow,
  type ContentTables,
  type ContentTypeRow,
  contentSchema,
  type EntryRow,
  type EntryStatus,
} from './db/schema.js';
export { type EntryDto, formatEntry, type PublicationState } from './entries/format.js';
export {
  type LoadContext,
  populate,
  type ReferenceLoader,
  ReferenceLoaders,
} from './entries/populate.js';
export {
  type FilterSpec,
  type PopulateSpec,
  parseFilters,
  parsePopulate,
  parseSort,
  type SortSpec,
} from './entries/query.js';
export {
  type EntryPage,
  EntryService,
  type ListOptions,
  type LocalizationInfo,
  type ReadOptions,
  type WriteOptions,
} from './entries/service.js';
export {
  type ContentOptions,
  type ContentOptionsInput,
  contentOptionsSchema,
  LOCALE_PATTERN,
} from './options.js';
export { CONTENT_PERMISSIONS } from './permissions.js';
export type {
  CompiledComponent,
  CompiledField,
  CompiledType,
  SchemaSnapshot,
} from './schema/compiler.js';
export {
  type ComponentInput,
  type ContentTypeInput,
  type ContentTypeOptions,
  type FieldDefinition,
  RESERVED_FIELD_NAMES,
} from './schema/definitions.js';
export * from './schema/field-types/builtins.js';
export { type FieldTypeInfo, FieldTypeRegistry } from './schema/field-types/registry.js';
export {
  type CompileContext,
  defineFieldType,
  type FieldTypeHandler,
  type IndexKind,
  type ReferenceSpec,
  type ReferenceValidationContext,
} from './schema/field-types/types.js';
export { sanitizeRichHtml, sanitizeRichJson } from './schema/sanitize.js';
export { type ComponentDto, ContentSchemaService, type ContentTypeDto } from './schema/service.js';
