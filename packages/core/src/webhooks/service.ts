import { asc, eq, sql } from 'drizzle-orm';
import { newId } from '../db/ids.js';
import type { DatabaseManager } from '../db/manager.js';
import type { CoreTables, WebhookRow } from '../db/schema/core.js';
import { matchesEventPattern } from '../events/types.js';
import { ModuleError, NotFoundError } from '../kernel/errors.js';
import { type PublicWebhook, type PublicWebhookWithSecret, toPublicWebhook } from './dto.js';
import { generateWebhookSecret } from './signature.js';
import { assertWebhookUrl, type UrlPolicy } from './url-guard.js';

export interface WebhookInput {
  name: string;
  url: string;
  events: string[];
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface DeliveryRecord {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/** Webhook subscriptions: CRUD, secret rotation and delivery bookkeeping. */
export class WebhookService {
  readonly #db: DatabaseManager;
  readonly #t: CoreTables;
  readonly #policy: UrlPolicy;

  constructor(deps: { db: DatabaseManager; tables: CoreTables; policy: UrlPolicy }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#policy = deps.policy;
  }

  get policy(): UrlPolicy {
    return this.#policy;
  }

  async list(): Promise<PublicWebhook[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.webhooks)
      .orderBy(asc(this.#t.webhooks.createdAt));
    return rows.map(toPublicWebhook);
  }

  async get(id: string): Promise<PublicWebhook> {
    return toPublicWebhook(await this.row(id));
  }

  async row(id: string): Promise<WebhookRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.webhooks)
      .where(eq(this.#t.webhooks.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError('Webhook not found.');
    return row;
  }

  async create(input: WebhookInput, createdBy: string | null): Promise<PublicWebhookWithSecret> {
    assertWebhookUrl(input.url, this.#policy);
    const secret = generateWebhookSecret();
    const [row] = await this.#db.current
      .insert(this.#t.webhooks)
      .values({
        id: newId('whk'),
        name: input.name,
        url: input.url,
        events: [...new Set(input.events)],
        secret,
        headers: input.headers ?? {},
        enabled: input.enabled ?? true,
        createdBy,
      })
      .returning();
    if (row === undefined) throw new ModuleError('Webhook insert returned no row.');
    return { ...toPublicWebhook(row), secret };
  }

  async update(id: string, input: Partial<WebhookInput>): Promise<PublicWebhook> {
    if (input.url !== undefined) assertWebhookUrl(input.url, this.#policy);
    const values: Partial<WebhookRow> = {};
    if (input.name !== undefined) values.name = input.name;
    if (input.url !== undefined) values.url = input.url;
    if (input.events !== undefined) values.events = [...new Set(input.events)];
    if (input.headers !== undefined) values.headers = input.headers;
    if (input.enabled !== undefined) {
      values.enabled = input.enabled;
      if (input.enabled) values.failureCount = 0;
    }
    if (Object.keys(values).length === 0) return this.get(id);
    const [row] = await this.#db.current
      .update(this.#t.webhooks)
      .set(values)
      .where(eq(this.#t.webhooks.id, id))
      .returning();
    if (row === undefined) throw new NotFoundError('Webhook not found.');
    return toPublicWebhook(row);
  }

  async delete(id: string): Promise<void> {
    const rows = await this.#db.current
      .delete(this.#t.webhooks)
      .where(eq(this.#t.webhooks.id, id))
      .returning();
    if (rows.length === 0) throw new NotFoundError('Webhook not found.');
  }

  async rotateSecret(id: string): Promise<PublicWebhookWithSecret> {
    const secret = generateWebhookSecret();
    const [row] = await this.#db.current
      .update(this.#t.webhooks)
      .set({ secret })
      .where(eq(this.#t.webhooks.id, id))
      .returning();
    if (row === undefined) throw new NotFoundError('Webhook not found.');
    return { ...toPublicWebhook(row), secret };
  }

  /** Enabled webhooks subscribed to `eventName` (directly or through a pattern). */
  async matching(eventName: string): Promise<WebhookRow[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.webhooks)
      .where(eq(this.#t.webhooks.enabled, true));
    return rows.filter((row) =>
      row.events.some((pattern) => matchesEventPattern(pattern, eventName)),
    );
  }

  async recordDelivery(id: string, record: DeliveryRecord): Promise<void> {
    const { webhooks } = this.#t;
    await this.#db.current
      .update(webhooks)
      .set(
        record.ok
          ? {
              lastStatus: record.status,
              lastError: null,
              lastDeliveredAt: new Date(),
              failureCount: 0,
            }
          : {
              lastStatus: record.status,
              lastError: record.error,
              failureCount: sql`${webhooks.failureCount} + 1`,
            },
      )
      .where(eq(webhooks.id, id));
  }
}
