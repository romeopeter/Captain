/**
 * The global, typed catalogue of domain events.
 *
 * Modules add their own events through declaration merging, so the compiler checks every emitter
 * and every subscriber against the same payload shape, across package boundaries:
 *
 * ```ts
 * declare module '@cpt/core' {
 *   interface CptEventMap {
 *     'product.created': { id: string; sku: string };
 *   }
 * }
 * ```
 */
export interface CptEventMap {
  'cpt.ready': { modules: string[] };
  'user.created': { id: string; email: string; roleId: string };
  'user.updated': { id: string };
  'user.deleted': { id: string };
  'role.created': { id: string; name: string };
  'role.updated': { id: string };
  'role.deleted': { id: string };
  'media.uploaded': { id: string; key: string; mimeType: string; size: number };
  'media.updated': { id: string };
  'media.deleted': { id: string; key: string };
  'link.created': LinkEventPayload;
  'link.removed': LinkEventPayload;
  'webhook.ping': { webhookId: string };
  'webhook.delivery.succeeded': {
    webhookId: string;
    event: string;
    status: number;
    attempts: number;
  };
  'webhook.delivery.failed': {
    webhookId: string;
    event: string;
    status: number | null;
    error: string;
    attempts: number;
  };
}

export interface LinkEventPayload {
  id: string;
  relation: string;
  sourceType: string;
  sourceId: string;
  targetType: string;
  targetId: string;
}

export type EventName = keyof CptEventMap & string;

/** Every event travels in an envelope: a unique id (for idempotency) plus the typed payload. */
export interface EventEnvelope<N extends EventName = EventName> {
  id: string;
  name: N;
  payload: CptEventMap[N];
  occurredAt: string;
}

export type EventHandler<N extends EventName> = (event: EventEnvelope<N>) => void | Promise<void>;
export type AnyEventHandler = (event: EventEnvelope) => void | Promise<void>;

export interface SubscribeOptions {
  /**
   * Stable subscriber id. Durable drivers (BullMQ) track delivery and retries per subscriber, so
   * ids must not change between deploys. Defaults to `<event>#<n>` in registration order.
   */
  id?: string;
}

export type EventBusDriver = 'memory' | 'bullmq';

/**
 * Publish/subscribe contract shared by every driver.
 *
 * Semantics: `emit` resolves once the bus has *accepted* the event (queued in memory or persisted
 * to Redis), never after handlers ran. Handlers execute asynchronously, isolated from each other
 * and from the publisher. Delivery is at-least-once on durable drivers, so handlers must be
 * idempotent (use `event.id` to de-duplicate).
 */
export interface EventBus {
  readonly driver: EventBusDriver;
  emit<N extends EventName>(name: N, payload: CptEventMap[N]): Promise<void>;
  on<N extends EventName>(
    name: N,
    handler: EventHandler<N>,
    options?: SubscribeOptions,
  ): () => void;
  /** Subscribes to every event (webhooks, audit logs, link cascades). */
  onAny(handler: AnyEventHandler, options?: SubscribeOptions): () => void;
  /** Starts consuming (durable drivers). Called by the kernel once every module has subscribed. */
  start(): Promise<void>;
  /** Resolves when every accepted event has been fully handled. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Matches an event name against a subscription pattern.
 *   `*`            -> everything
 *   `product.*`    -> product.created, product.variant.updated, ...
 *   `media.uploaded` -> exact match
 */
export function matchesEventPattern(pattern: string, name: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return name.startsWith(pattern.slice(0, -1));
  return pattern === name;
}

export const EVENT_PATTERN = /^(\*|[a-z0-9-]+(\.[a-z0-9-]+)*(\.\*)?)$/;
