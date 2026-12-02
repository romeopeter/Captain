/**
 * A minimal FIFO async mutex.
 *
 * SQLite allows exactly one writer at a time. Captain serializes write transactions in-process
 * with this mutex, so concurrent requests queue fairly instead of racing for the database lock and
 * failing with SQLITE_BUSY. `busy_timeout` still protects against *other processes* writing to the
 * same file.
 */
export class Mutex {
  #tail: Promise<void> = Promise.resolve();
  #pending = 0;

  /** Number of callers holding or waiting for the lock. */
  get pending(): number {
    return this.#pending;
  }

  async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.#tail;
    let release: () => void = () => undefined;
    this.#tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#pending++;
    try {
      await previous;
      return await task();
    } finally {
      this.#pending--;
      release();
    }
  }
}
