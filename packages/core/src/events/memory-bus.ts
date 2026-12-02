import { newId } from '../db/ids.js';
import type { Logger } from '../kernel/logger.js';
import type {
  AnyEventHandler,
  CptEventMap,
  EventBus,
  EventEnvelope,
  EventHandler,
  EventName,
  SubscribeOptions,
} from './types.js';

interface Subscription {
  id: string;
  handler: AnyEventHandler;
}

/**
 * In-process event bus: zero infrastructure, ideal for development and single-instance deploys.
 *
 * Each handler runs on its own macrotask (setImmediate), so a slow or failing subscriber never
 * blocks the publisher or other subscribers. Failures are logged, not retried. Events accepted but
 * not yet handled are lost if the process crashes; use the BullMQ driver when that matters.
 */
export class MemoryEventBus implements EventBus {
  readonly driver = 'memory' as const;
  readonly #logger: Logger;
  readonly #handlers = new Map<string, Subscription[]>();
  readonly #anyHandlers: Subscription[] = [];
  readonly #inflight = new Set<Promise<void>>();
  #counter = 0;
  #closed = false;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  async emit<N extends EventName>(name: N, payload: CptEventMap[N]): Promise<void> {
    if (this.#closed) {
      this.#logger.warn({ event: name }, 'event emitted after the bus was closed; dropped');
      return;
    }
    const envelope: EventEnvelope<N> = {
      id: newId('evt'),
      name,
      payload,
      occurredAt: new Date().toISOString(),
    };
    const subscribers = [...(this.#handlers.get(name) ?? []), ...this.#anyHandlers];
    for (const subscriber of subscribers) {
      this.#dispatch(subscriber, envelope as EventEnvelope);
    }
  }

  on<N extends EventName>(
    name: N,
    handler: EventHandler<N>,
    options: SubscribeOptions = {},
  ): () => void {
    const list = this.#handlers.get(name) ?? [];
    const subscription: Subscription = {
      id: options.id ?? `${name}#${++this.#counter}`,
      handler: handler as AnyEventHandler,
    };
    list.push(subscription);
    this.#handlers.set(name, list);
    return () => {
      const current = this.#handlers.get(name);
      if (current === undefined) return;
      const index = current.indexOf(subscription);
      if (index !== -1) current.splice(index, 1);
    };
  }

  onAny(handler: AnyEventHandler, options: SubscribeOptions = {}): () => void {
    const subscription: Subscription = { id: options.id ?? `*#${++this.#counter}`, handler };
    this.#anyHandlers.push(subscription);
    return () => {
      const index = this.#anyHandlers.indexOf(subscription);
      if (index !== -1) this.#anyHandlers.splice(index, 1);
    };
  }

  async start(): Promise<void> {
    // Nothing to start: handlers are invoked directly.
  }

  async drain(): Promise<void> {
    // Handlers may emit further events; keep waiting until the system is quiet.
    while (this.#inflight.size > 0) {
      await Promise.allSettled([...this.#inflight]);
    }
  }

  async close(): Promise<void> {
    await this.drain();
    this.#closed = true;
  }

  #dispatch(subscription: Subscription, envelope: EventEnvelope): void {
    const task = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => subscription.handler(envelope))
      .catch((error: unknown) => {
        this.#logger.error(
          { err: error, event: envelope.name, eventId: envelope.id, subscriber: subscription.id },
          'event handler failed',
        );
      })
      .finally(() => {
        this.#inflight.delete(task);
      });
    this.#inflight.add(task);
  }
}
