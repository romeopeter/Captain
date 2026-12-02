import type { Job, Queue, Worker } from 'bullmq';
import { optionalImport } from '../db/drivers/optional-import.js';
import { newId } from '../db/ids.js';
import { ConfigError } from '../kernel/errors.js';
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

export interface BullMQEventBusOptions {
  redisUrl: string;
  queueName: string;
  concurrency: number;
  attempts: number;
  backoffMs: number;
  /** How long startup waits for Redis before failing (default 10 s). */
  connectTimeoutMs?: number;
}

interface JobData {
  envelope: EventEnvelope;
  subscriber: string;
}

interface Subscription {
  id: string;
  handler: AnyEventHandler;
}

/** `redis://user:secret@host` -> `redis://user:***@host`, for error messages and logs. */
function redact(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return 'the configured REDIS_URL';
  }
}

/**
 * Durable, multi-instance event bus on Redis via BullMQ.
 *
 * Fan-out happens at publish time: one job per (event, subscriber). Each subscriber is therefore
 * retried independently with exponential backoff: a failing webhook dispatcher never causes the
 * link-cascade handler to run twice. Jobs are consumed by whichever instance is free (competing
 * consumers), which is correct because every instance of the monolith registers the same
 * subscribers under the same stable ids.
 *
 * The Redis client is created here from the URL (BullMQ 6 needs `ioredis` installed and takes the
 * client as its connection; a bare `url` option would be ignored and silently mean localhost).
 * Startup fails fast with a clear error when Redis is unreachable, instead of waiting forever.
 */
export async function createBullMQEventBus(
  options: BullMQEventBusOptions,
  logger: Logger,
): Promise<EventBus> {
  const purpose = 'events.driver "bullmq"';
  const bullmq = await optionalImport(() => import('bullmq'), 'bullmq', purpose);
  const { Redis } = await optionalImport(() => import('ioredis'), 'ioredis', purpose);
  // Workers issue blocking commands: BullMQ requires maxRetriesPerRequest = null.
  const connection = new Redis(options.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
  let reported = false;
  connection.on('error', (error: Error) => {
    if (reported) return;
    reported = true;
    logger.warn({ err: error, redis: redact(options.redisUrl) }, 'Redis connection error');
  });

  const timeoutMs = options.connectTimeoutMs ?? 10_000;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      connection.connect().then(() => connection.ping()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    connection.disconnect();
    throw new ConfigError(
      `Could not reach Redis at ${redact(options.redisUrl)} (events.driver "bullmq"): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    clearTimeout(timer);
  }
  reported = false;

  const queue: Queue<JobData> = new bullmq.Queue<JobData>(options.queueName, {
    connection,
    defaultJobOptions: {
      attempts: options.attempts,
      backoff: { type: 'exponential', delay: options.backoffMs },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 5000 },
    },
  });
  const createWorker = (process: (job: Job<JobData>) => Promise<void>): Worker<JobData> =>
    new bullmq.Worker<JobData>(options.queueName, process, {
      connection,
      concurrency: options.concurrency,
    });
  return new BullMQEventBus(queue, createWorker, logger, async () => {
    await connection.quit();
  });
}

class BullMQEventBus implements EventBus {
  readonly driver = 'bullmq' as const;
  readonly #queue: Queue<JobData>;
  readonly #createWorker: (process: (job: Job<JobData>) => Promise<void>) => Worker<JobData>;
  readonly #logger: Logger;
  readonly #subscriptions = new Map<string, Subscription>();
  readonly #byEvent = new Map<string, Subscription[]>();
  readonly #any: Subscription[] = [];
  readonly #disconnect: () => Promise<void>;
  #worker: Worker<JobData> | undefined;
  #counter = 0;

  constructor(
    queue: Queue<JobData>,
    createWorker: (process: (job: Job<JobData>) => Promise<void>) => Worker<JobData>,
    logger: Logger,
    disconnect: () => Promise<void>,
  ) {
    this.#queue = queue;
    this.#createWorker = createWorker;
    this.#logger = logger;
    this.#disconnect = disconnect;
  }

  async emit<N extends EventName>(name: N, payload: CptEventMap[N]): Promise<void> {
    const envelope: EventEnvelope = {
      id: newId('evt'),
      name,
      payload,
      occurredAt: new Date().toISOString(),
    } as EventEnvelope;
    const subscribers = [...(this.#byEvent.get(name) ?? []), ...this.#any];
    if (subscribers.length === 0) return;
    await this.#queue.addBulk(
      subscribers.map((subscriber) => ({
        name,
        data: { envelope, subscriber: subscriber.id },
        // Deterministic job ids make a retried publish idempotent at the queue level.
        opts: { jobId: `${envelope.id}__${sanitize(subscriber.id)}` },
      })),
    );
  }

  on<N extends EventName>(
    name: N,
    handler: EventHandler<N>,
    options: SubscribeOptions = {},
  ): () => void {
    const subscription = this.#register(
      options.id ?? `${name}#${++this.#counter}`,
      handler as AnyEventHandler,
    );
    const list = this.#byEvent.get(name) ?? [];
    list.push(subscription);
    this.#byEvent.set(name, list);
    return () => {
      this.#subscriptions.delete(subscription.id);
      const current = this.#byEvent.get(name) ?? [];
      const index = current.indexOf(subscription);
      if (index !== -1) current.splice(index, 1);
    };
  }

  onAny(handler: AnyEventHandler, options: SubscribeOptions = {}): () => void {
    const subscription = this.#register(options.id ?? `*#${++this.#counter}`, handler);
    this.#any.push(subscription);
    return () => {
      this.#subscriptions.delete(subscription.id);
      const index = this.#any.indexOf(subscription);
      if (index !== -1) this.#any.splice(index, 1);
    };
  }

  async start(): Promise<void> {
    if (this.#worker !== undefined) return;
    const worker = this.#createWorker(async (job) => {
      const subscription = this.#subscriptions.get(job.data.subscriber);
      if (subscription === undefined) {
        this.#logger.warn(
          { subscriber: job.data.subscriber, event: job.data.envelope.name },
          'no subscriber registered for queued event; skipping',
        );
        return;
      }
      await subscription.handler(job.data.envelope);
    });
    worker.on('failed', (job, error) => {
      this.#logger.error(
        {
          err: error,
          event: job?.data.envelope.name,
          subscriber: job?.data.subscriber,
          attempts: job?.attemptsMade,
        },
        'event handler failed',
      );
    });
    worker.on('error', (error) => this.#logger.error({ err: error }, 'event worker error'));
    this.#worker = worker;
    await worker.waitUntilReady();
  }

  /** Waits until no job is waiting, active or scheduled for retry (bounded: never hangs forever). */
  async drain(timeoutMs = 30_000): Promise<void> {
    if (this.#worker === undefined) return;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const counts = await this.#queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized');
      const pending = Object.values(counts).reduce((sum, value) => sum + value, 0);
      if (pending === 0) return;
      if (Date.now() > deadline) {
        throw new Error(
          `The event queue did not drain within ${timeoutMs} ms: ${JSON.stringify(counts)}.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async close(): Promise<void> {
    await this.#worker?.close();
    await this.#queue.close();
    await this.#disconnect();
  }

  #register(id: string, handler: AnyEventHandler): Subscription {
    if (this.#subscriptions.has(id)) {
      throw new Error(
        `Event subscriber id "${id}" is already registered; subscriber ids must be unique.`,
      );
    }
    const subscription: Subscription = { id, handler };
    this.#subscriptions.set(id, subscription);
    return subscription;
  }
}

function sanitize(id: string): string {
  return id.replace(/[^A-Za-z0-9_.#-]/g, '-');
}
