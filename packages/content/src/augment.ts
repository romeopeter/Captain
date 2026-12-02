import type { EntryStatus } from './db/schema.js';
import type { EntryService } from './entries/service.js';
import type { ContentOptionsInput } from './options.js';
import type { FieldTypeRegistry } from './schema/field-types/registry.js';
import type { ContentSchemaService } from './schema/service.js';

/** Payload of every `content.entry.*` event. `id` is the document id. */
export interface ContentEntryEvent {
  id: string;
  contentType: string;
  locale: string | null;
  status?: EntryStatus;
}

/**
 * Declaration merging: installing @cpt/content teaches the kernel's typed registries about the
 * content module's options, events and services, with no change to @cpt/core.
 */
declare module '@cpt/core' {
  interface CptModuleOptions {
    content: ContentOptionsInput;
  }

  interface CptEventMap {
    'content.type.created': { id: string; apiId: string };
    'content.type.updated': { id: string; apiId: string };
    'content.type.deleted': { id: string; apiId: string };
    'content.component.created': { id: string; uid: string };
    'content.component.updated': { id: string; uid: string };
    'content.component.deleted': { id: string; uid: string };
    'content.entry.created': ContentEntryEvent;
    'content.entry.updated': ContentEntryEvent;
    'content.entry.published': ContentEntryEvent;
    'content.entry.unpublished': ContentEntryEvent;
    /** One locale of a document was removed; other locales remain. */
    'content.entry.localization.deleted': ContentEntryEvent;
    /** The whole document (every locale and status) was removed. */
    'content.entry.deleted': ContentEntryEvent;
  }

  interface CptServices {
    'content.schema': ContentSchemaService;
    'content.entries': EntryService;
    'content.fieldTypes': FieldTypeRegistry;
  }
}
