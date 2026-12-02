import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createBullMQEventBus,
  DatabaseManager,
  type EventEnvelope,
  MemoryEventBus,
  matchesEventPattern,
  TransactionalEventBus,
} from '../src/index.js';
import { createTempDir, testDatabaseTargets } from '../src/testing/index.js';
import { silentLogger } from './helpers.js';

describe('matchesEventPattern', () => {
  it.each([
    ['*', 'media.uploaded', true],
    ['media.*', 'media.uploaded', true],
    ['media.*', 'media', false],
    ['product.*', 'product.variant.updated', true],
    ['media.uploaded', 'media.uploaded', true],
    ['media.uploaded', 'media.deleted', false],
  ])('%s vs %s -> %s', (pattern, name, expected) => {
    expect(matchesEventPattern(pattern, name)).toBe(expected);
  });
});

describe('MemoryEventBus', () => {
  it('delivers typed envelopes asynchronously, after emit resolves', async () => {
    const bus = new MemoryEventBus(silentLogger);
    const received: EventEnvelope<'user.created'>[] = [];
    bus.on('user.created', (event) => {
      received.push(event);
    });
    await bus.emit('user.created', { id: 'usr_1', email: 'a@b.co', roleId: 'role_1' });
    expect(received).toHaveLength(0);
    await bus.drain();
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ name: 'user.created', payload: { id: 'usr_1' } });
    expect(received[0]?.id).toMatch(/^evt_/);
  });

  it('isolates failing handlers from each other and from the publisher', async () => {
    const logger = { ...silentLogger, error: vi.fn() } as unknown as typeof silentLogger;
    const bus = new MemoryEventBus(logger);
    const healthy = vi.fn();
    bus.on('role.deleted', () => {
      throw new Error('subscriber bug');
    });
    bus.on('role.deleted', healthy);
    await expect(bus.emit('role.deleted', { id: 'role_1' })).resolves.toBeUndefined();
    await bus.drain();
    expect(healthy).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('supports wildcard subscribers, unsubscription and cascading drains', async () => {
    const bus = new MemoryEventBus(silentLogger);
    const names: string[] = [];
    const off = bus.onAny((event) => {
      names.push(event.name);
    });
    bus.on('role.created', async () => {
      await bus.emit('role.updated', { id: 'role_1' });
    });
    await bus.emit('role.created', { id: 'role_1', name: 'editor' });
    await bus.drain();
    expect(names).toEqual(['role.created', 'role.updated']);
    off();
    await bus.emit('role.deleted', { id: 'role_1' });
    await bus.drain();
    expect(names).toHaveLength(2);
  });
});

describe('TransactionalEventBus', () => {
  const root = createTempDir();
  let db: DatabaseManager;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const [sqlite] = testDatabaseTargets({});
    if (sqlite === undefined) throw new Error('the SQLite test target is always available');
    const database = await sqlite.create();
    cleanup = database.cleanup;
    db = await DatabaseManager.connect({ url: database.url, root: root.path }, silentLogger);
  });

  afterAll(async () => {
    await db.close();
    await cleanup();
    root.cleanup();
  });

  it('publishes events raised inside a transaction only after commit', async () => {
    const inner = new MemoryEventBus(silentLogger);
    const bus = new TransactionalEventBus(inner, db);
    const seen: string[] = [];
    bus.onAny((event) => {
      seen.push(event.name);
    });

    await db.transaction(async () => {
      await bus.emit('role.created', { id: 'role_1', name: 'editor' });
      await inner.drain();
      expect(seen).toEqual([]);
    });
    await inner.drain();
    expect(seen).toEqual(['role.created']);

    await expect(
      db.transaction(async () => {
        await bus.emit('role.deleted', { id: 'role_1' });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await inner.drain();
    expect(seen).toEqual(['role.created']);
  });

  it('publishes immediately outside transactions', async () => {
    const inner = new MemoryEventBus(silentLogger);
    const bus = new TransactionalEventBus(inner, db);
    const handler = vi.fn();
    bus.on('role.updated', handler);
    await bus.emit('role.updated', { id: 'role_2' });
    await bus.drain();
    expect(handler).toHaveBeenCalledOnce();
  });
});

const redisUrl = process.env.CPT_TEST_REDIS_URL;

describe.skipIf(redisUrl === undefined || redisUrl === '')(
  'BullMQ event bus (requires CPT_TEST_REDIS_URL)',
  () => {
    it('delivers through Redis and retries each subscriber independently', async () => {
      const queueName = `cpt-test-${Date.now()}`;
      const bus = await createBullMQEventBus(
        { redisUrl: redisUrl as string, queueName, concurrency: 2, attempts: 3, backoffMs: 10 },
        silentLogger,
      );
      let flakyCalls = 0;
      const stable = vi.fn();
      bus.on(
        'role.created',
        () => {
          flakyCalls++;
          if (flakyCalls < 2) throw new Error('transient');
        },
        { id: 'test.flaky' },
      );
      bus.on('role.created', stable, { id: 'test.stable' });
      try {
        await bus.start();
        await bus.emit('role.created', { id: 'role_1', name: 'editor' });
        await bus.drain();
        expect(flakyCalls).toBe(2);
        expect(stable).toHaveBeenCalledOnce();
      } finally {
        await bus.close();
      }
    });
  },
);

describe('BullMQ event bus startup', () => {
  it('fails fast with a clear error when Redis is unreachable', async () => {
    const started = Date.now();
    await expect(
      createBullMQEventBus(
        {
          redisUrl: 'redis://user:hunter2@127.0.0.1:6399',
          queueName: 'cpt-unreachable',
          concurrency: 1,
          attempts: 1,
          backoffMs: 10,
          connectTimeoutMs: 2_000,
        },
        silentLogger,
      ),
    ).rejects.toThrow(/Could not reach Redis at redis:\/\/user:\*\*\*@127\.0\.0\.1:6399/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
