import { basename } from 'node:path';
import { and, desc, eq, like, type SQL } from 'drizzle-orm';
import type { ResolvedCptConfig } from '../config/types.js';
import { newId } from '../db/ids.js';
import type { DatabaseManager } from '../db/manager.js';
import type { CoreTables, MediaVariant } from '../db/schema/core.js';
import type { EventBus } from '../events/types.js';
import { offsetOf, type Page, type PageRequest, pageOf } from '../http/pagination.js';
import {
  ModuleError,
  NotFoundError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  ValidationError,
} from '../kernel/errors.js';
import type { Logger } from '../kernel/logger.js';
import { type PublicMedia, toPublicMedia } from './dto.js';
import {
  inspectImage,
  mimeTypeForFormat,
  PROCESSABLE_IMAGE_TYPES,
  renderVariants,
} from './image.js';
import { extensionFor, isMimeTypeAllowed, normalizeMimeType, sniffMimeType } from './mime.js';
import type { StorageDriver, StoredObject } from './storage.js';

export interface UploadInput {
  filename: string;
  body: Uint8Array;
  /** Client-declared type; only trusted when the content cannot be sniffed. */
  contentType?: string | undefined;
  alt?: string | null | undefined;
  caption?: string | null | undefined;
  uploadedBy?: string | null | undefined;
}

export interface UpdateMediaInput {
  filename?: string;
  alt?: string | null;
  caption?: string | null;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document';

export interface MediaListRequest extends PageRequest {
  kind?: MediaKind | undefined;
  search?: string | undefined;
}

/**
 * The media library: validates uploads, stores originals and optimized variants through the
 * configured StorageDriver, and keeps the `cpt_media` catalogue.
 */
export class MediaService {
  readonly #db: DatabaseManager;
  readonly #t: CoreTables;
  readonly #storage: StorageDriver;
  readonly #events: EventBus;
  readonly #config: ResolvedCptConfig['media'];
  readonly #logger: Logger;

  constructor(deps: {
    db: DatabaseManager;
    tables: CoreTables;
    storage: StorageDriver;
    events: EventBus;
    config: ResolvedCptConfig['media'];
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#storage = deps.storage;
    this.#events = deps.events;
    this.#config = deps.config;
    this.#logger = deps.logger;
  }

  async upload(input: UploadInput): Promise<PublicMedia> {
    if (input.body.byteLength === 0) throw new ValidationError('The uploaded file is empty.');
    if (input.body.byteLength > this.#config.maxUploadBytes) {
      throw new PayloadTooLargeError(`Files may be at most ${this.#config.maxUploadBytes} bytes.`);
    }

    const mimeType =
      sniffMimeType(input.body) ??
      normalizeMimeType(input.contentType) ??
      'application/octet-stream';
    if (!isMimeTypeAllowed(mimeType, this.#config.allowedMimeTypes)) {
      throw new UnsupportedMediaTypeError(`Files of type "${mimeType}" are not allowed.`);
    }

    const id = newId('med');
    const now = new Date();
    const directory = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const stem = id.toLowerCase();
    const key = `${directory}/${stem}${extensionFor(mimeType)}`;
    const image = PROCESSABLE_IMAGE_TYPES.has(mimeType)
      ? await inspectImage(input.body)
      : undefined;

    const stored: StoredObject[] = [];
    try {
      const original = await this.#storage.put({ key, body: input.body, contentType: mimeType });
      stored.push(original);

      const variants: MediaVariant[] = [];
      if (image !== undefined && !image.animated && this.#config.optimize) {
        if (this.#storage.capabilities.transforms) {
          variants.push(...this.#transformVariants(original.key, image.width));
        } else {
          const rendered = await renderVariants(input.body, image, this.#config);
          for (const variant of rendered) {
            const object = await this.#storage.put({
              key: `${directory}/${stem}/${variant.name}`,
              body: variant.body,
              contentType: variant.mimeType,
            });
            stored.push(object);
            variants.push({
              name: variant.name,
              key: object.key,
              url: object.url,
              mimeType: variant.mimeType,
              format: variant.format,
              width: variant.width,
              height: variant.height,
              size: object.size,
            });
          }
        }
      }

      const [row] = await this.#db.current
        .insert(this.#t.media)
        .values({
          id,
          driver: this.#storage.name,
          key: original.key,
          url: original.url,
          filename: sanitizeFilename(input.filename),
          mimeType,
          size: input.body.byteLength,
          width: image?.width ?? null,
          height: image?.height ?? null,
          alt: input.alt ?? null,
          caption: input.caption ?? null,
          variants,
          metadata: image === undefined ? {} : { format: image.format, animated: image.animated },
          uploadedBy: input.uploadedBy ?? null,
        })
        .returning();
      if (row === undefined) throw new ModuleError('Media insert returned no row.');
      await this.#events.emit('media.uploaded', { id, key: row.key, mimeType, size: row.size });
      return toPublicMedia(row);
    } catch (error) {
      // Compensate: never leave orphaned objects in storage for a row that does not exist.
      await Promise.allSettled(stored.map((object) => this.#storage.delete(object.key)));
      throw error;
    }
  }

  async list(request: MediaListRequest): Promise<Page<PublicMedia>> {
    const { media } = this.#t;
    const conditions: SQL[] = [];
    if (request.kind !== undefined) conditions.push(kindCondition(media.mimeType, request.kind));
    if (request.search !== undefined && request.search !== '') {
      conditions.push(this.#db.ilike(media.filename, request.search));
    }
    const where = conditions.length === 0 ? undefined : and(...conditions);
    const [rows, totalRows] = await Promise.all([
      this.#db.current
        .select()
        .from(media)
        .where(where)
        .orderBy(desc(media.createdAt), desc(media.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(media, where),
    ]);
    return pageOf(rows.map(toPublicMedia), Number(totalRows), request);
  }

  async get(id: string): Promise<PublicMedia> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.media)
      .where(eq(this.#t.media.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError('Media not found.');
    return toPublicMedia(row);
  }

  async update(id: string, input: UpdateMediaInput): Promise<PublicMedia> {
    const values: { filename?: string; alt?: string | null; caption?: string | null } = {};
    if (input.filename !== undefined) values.filename = sanitizeFilename(input.filename);
    if (input.alt !== undefined) values.alt = input.alt;
    if (input.caption !== undefined) values.caption = input.caption;
    if (Object.keys(values).length === 0) return this.get(id);
    const [row] = await this.#db.current
      .update(this.#t.media)
      .set(values)
      .where(eq(this.#t.media.id, id))
      .returning();
    if (row === undefined) throw new NotFoundError('Media not found.');
    await this.#events.emit('media.updated', { id });
    return toPublicMedia(row);
  }

  /** Deletes the catalogue row, then (after commit) the stored objects. */
  async delete(id: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const [row] = await tx.delete(this.#t.media).where(eq(this.#t.media.id, id)).returning();
      if (row === undefined) throw new NotFoundError('Media not found.');
      const keys =
        row.driver === this.#storage.name ? [row.key, ...row.variants.map((v) => v.key)] : [];
      await this.#db.afterCommit(async () => {
        const results = await Promise.allSettled(
          [...new Set(keys)].map((key) => this.#storage.delete(key)),
        );
        for (const result of results) {
          if (result.status === 'rejected') {
            this.#logger.warn(
              { err: result.reason, mediaId: id },
              'failed to delete stored object',
            );
          }
        }
      });
      await this.#events.emit('media.deleted', { id, key: row.key });
    });
  }

  /** Variant descriptors for drivers that render on demand (no bytes stored). */
  #transformVariants(key: string, originalWidth: number): MediaVariant[] {
    const variants: MediaVariant[] = [];
    for (const format of this.#config.formats) {
      for (const width of this.#config.breakpoints.filter((w) => w < originalWidth)) {
        variants.push({
          name: `w${width}.${format}`,
          key,
          url: this.#storage.url(key, { width, format, quality: this.#config.quality }),
          mimeType: mimeTypeForFormat(format),
          format,
          width,
          height: null,
          size: null,
        });
      }
    }
    return variants;
  }
}

function kindCondition(column: CoreTables['media']['mimeType'], kind: MediaKind): SQL {
  switch (kind) {
    case 'image':
      return like(column, 'image/%');
    case 'video':
      return like(column, 'video/%');
    case 'audio':
      return like(column, 'audio/%');
    case 'document':
      return like(column, 'application/%');
  }
}

/** Keeps the display name only: no directories, no control characters, bounded length. */
export function sanitizeFilename(filename: string): string {
  const printable = [...filename].filter((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f;
  });
  const name = basename(printable.join('').replace(/\\/g, '/')).trim().slice(0, 255);
  return name === '' ? 'upload' : name;
}
