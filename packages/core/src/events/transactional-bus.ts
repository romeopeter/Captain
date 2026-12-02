import type { DatabaseManager } from '../db/manager.js';
import type {
  AnyEventHandler,
  CptEventMap,
  EventBus,
  EventHandler,
  EventName,
  SubscribeOptions,
} from './types.js';

/**
 * Wraps any EventBus so that events emitted inside a database transaction are published only
 * after that transaction commits, and are dropped if it rolls back.
 *
 * Without this, a subscriber could react to `product.created` for a product whose INSERT was then
 * rolled back, or (worse) query the product before the commit and not find it. This is the
 * in-process half of the Transactional Outbox pattern; a durable outbox table can be added later
 * without changing any publisher.
 */
export class TransactionalEventBus implements EventBus {
  readonly #inner: EventBus;
  readonly #db: DatabaseManager;

  constructor(inner: EventBus, db: DatabaseManager) {
    this.#inner = inner;
    this.#db = db;
  }

  get driver() {
    return this.#inner.driver;
  }

  async emit<N extends EventName>(name: N, payload: CptEventMap[N]): Promise<void> {
    if (!this.#db.inTransaction) {
      await this.#inner.emit(name, payload);
      return;
    }
    await this.#db.afterCommit(() => this.#inner.emit(name, payload));
  }

  on<N extends EventName>(
    name: N,
    handler: EventHandler<N>,
    options?: SubscribeOptions,
  ): () => void {
    return this.#inner.on(name, handler, options);
  }

  onAny(handler: AnyEventHandler, options?: SubscribeOptions): () => void {
    return this.#inner.onAny(handler, options);
  }

  start(): Promise<void> {
    return this.#inner.start();
  }

  drain(): Promise<void> {
    return this.#inner.drain();
  }

  close(): Promise<void> {
    return this.#inner.close();
  }
}
