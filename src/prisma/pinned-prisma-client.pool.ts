import {
  HttpStatus,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
export interface PinnedClient { $connect(): Promise<void>; $disconnect(): Promise<void>; }
export interface PinnedPoolOptions<T extends PinnedClient> { createClient: () => T; max?: number; acquireTimeoutMs?: number; maxWaiting?: number; }

/**
 * A PrismaClient whose pg pool holds exactly ONE connection, so every query it runs goes over the
 * same connection. That is what makes an explicit `BEGIN` / `COMMIT` safe: with a normal pool the
 * `BEGIN` could land on one connection and the `INSERT` on another.
 */
export interface PinnedPrismaClient<T extends PinnedClient> {
  readonly client: T;
}

interface Waiter<T extends PinnedClient> {
  resolve: (leased: PinnedPrismaClient<T>) => void;
  reject: (error: Error) => void;
  settled: boolean;
}

/**
 * The pool has nothing to give and the caller is not going to wait any longer.
 *
 * A 503 rather than a 500: nothing is wrong with the request, the service is simply at capacity,
 * and that is something a client or a load balancer can act on.
 */
export class PinnedPoolExhaustedException extends ServiceUnavailableException {
  constructor(reason: string) {
    super({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      devKey: 'COMMON_TX_POOL_EXHAUSTED',
      message: 'سرویس در حال حاضر ظرفیت پاسخ‌گویی ندارد',
      reason,
    });
  }
}

/**
 * Leases pinned clients to the workflow transaction manager.
 *
 * Creating one costs a connection handshake, so they are kept and reused rather than built per
 * request. `GATEWAY_TX_POOL_MAX` caps how many exist at once; past that, `acquire` waits for a
 * release instead of opening more connections.
 */
export class PinnedPrismaClientPool<T extends PinnedClient> implements OnModuleDestroy {
  private readonly logger = new Logger(PinnedPrismaClientPool.name);
  private readonly idle: PinnedPrismaClient<T>[] = [];
  private readonly waiting: Waiter<T>[] = [];
  private readonly all: PinnedPrismaClient<T>[] = [];

  /**
   * How many pinned connections may exist at once.
   *
   * It cannot be removed, however many connections the database is willing to give: one pinned
   * client is one Postgres backend, and Postgres has its own `max_connections`. Without a cap,
   * a burst opens connections until the SERVER refuses — and then nothing works, health checks
   * included, instead of the burst simply queueing. So the number is a deployment decision
   * (`GATEWAY_TX_POOL_MAX`, set from whatever the database is provisioned for) and the cap itself
   * is not optional.
   */
  private readonly max: number;

  /**
   * How long a caller waits for a connection before giving up.
   *
   * Waiting forever is the worst possible behaviour under load: requests pile up invisibly, every
   * one of them holding its HTTP connection, and the service looks alive while answering nothing.
   * A caller that gives up returns a 503 the caller can see, retry or shed.
   */
  private readonly acquireTimeoutMs: number;

  /**
   * How many callers may be queued at once.
   *
   * Past this the queue itself is the problem: everyone in it will time out anyway, so refusing
   * immediately sheds the load instead of spending ten seconds per request discovering it.
   * Defaults to four times the pool, which is a queue that can plausibly drain.
   */
  private readonly maxWaiting: number;

  constructor(private readonly options: PinnedPoolOptions<T>) {
    this.max = options.max ?? 10;
    this.acquireTimeoutMs = options.acquireTimeoutMs ?? 10000;
    this.maxWaiting = options.maxWaiting ?? this.max * 4;
    for (const n of [this.max, this.acquireTimeoutMs, this.maxWaiting]) if (!Number.isSafeInteger(n) || n < 1) throw new Error('Invalid pool limit');
  }

  private destroyed = false;
  private pendingCreates = 0;

  async acquire(): Promise<PinnedPrismaClient<T>> {
    if (this.destroyed) {
      throw new Error('Pinned Prisma client pool is closed');
    }

    const free = this.idle.pop();
    if (free) {
      return free;
    }

    if (this.all.length + this.pendingCreates < this.max) {
      return this.create();
    }

    if (this.waiting.length >= this.maxWaiting) {
      throw new PinnedPoolExhaustedException(
        `no database connection available: ${this.all.length + this.pendingCreates} in use and ${this.waiting.length} already waiting`,
      );
    }

    return this.waitForOne();
  }

  /**
   * Waits for a release, and gives up when `acquireTimeoutMs` passes.
   *
   * The waiter takes itself out of the queue on the way out. Leaving it there would hand the next
   * connection to a caller that stopped listening, and that connection would then be lost: nobody
   * releases what nobody received.
   */
  private waitForOne(): Promise<PinnedPrismaClient<T>> {
    return new Promise<PinnedPrismaClient<T>>((resolve, reject) => {
      const waiter: Waiter<T> = {
        settled: false,
        resolve: (leased) => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(timer);
          this.removeWaiter(waiter);
          resolve(leased);
        },
        reject: (error) => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(timer);
          this.removeWaiter(waiter);
          reject(error);
        },
      };

      const timer = setTimeout(() => {
        waiter.reject(
          new PinnedPoolExhaustedException(
            `no database connection available after ${this.acquireTimeoutMs}ms`,
          ),
        );
      }, this.acquireTimeoutMs);

      this.waiting.push(waiter);
    });
  }

  private removeWaiter(waiter: Waiter<T>): void {
    const index = this.waiting.indexOf(waiter);
    if (index >= 0) {
      this.waiting.splice(index, 1);
    }
  }

  /** Always call this, on both the happy and the failing path, or the connection is lost. */
  release(leased: PinnedPrismaClient<T>): void {
    if (this.destroyed) {
      const index = this.all.indexOf(leased);
      if (index >= 0) {
        this.all.splice(index, 1);
      }
      void leased.client.$disconnect().catch(() => undefined);
      return;
    }
    if (!this.all.includes(leased) || this.idle.includes(leased)) {
      return;
    }
    const next = this.waiting.shift();
    if (next) {
      next.resolve(leased);
      return;
    }
    this.idle.push(leased);
  }

  /**
   * Throws the connection away instead of handing it to the next caller.
   *
   * For a connection whose transaction state is no longer known — a `BEGIN`, `COMMIT` or
   * `ROLLBACK` that failed. Releasing such a client would put a connection with an open
   * transaction back in the pool, and the next lease would start its `BEGIN` inside someone
   * else's unfinished one. A lost connection costs a handshake; a poisoned one corrupts the next
   * workflow that borrows it.
   *
   * The slot is freed either way, so a waiting caller gets a freshly created client rather than
   * waiting forever.
   */
  discard(leased: PinnedPrismaClient<T>): void {
    const index = this.all.indexOf(leased);
    if (index >= 0) {
      this.all.splice(index, 1);
    }
    const idleIndex = this.idle.indexOf(leased);
    if (idleIndex >= 0) {
      this.idle.splice(idleIndex, 1);
    }

    void leased.client
      .$disconnect()
      .catch((error: unknown) =>
        this.logger.error(
          'Disconnecting a poisoned pinned Prisma client failed',
          error instanceof Error ? error.stack : String(error),
        ),
      );

    if (this.destroyed) {
      return;
    }

    // Someone is waiting on a slot that just opened up: give them a new client, not this one.
    const next = this.waiting.shift();
    if (!next) {
      return;
    }

    void this.create()
      .then((replacement) => {
        if (next.settled) {
          this.release(replacement);
        } else {
          next.resolve(replacement);
        }
      })
      .catch((error: unknown) => {
        this.logger.error(
          'Replacing a discarded pinned Prisma client failed',
          error instanceof Error ? error.stack : String(error),
        );
        // Put the waiter back so the next release serves it rather than leaving it stranded. It
        // still has its own timeout, so it cannot wait forever either way.
        if (!next.settled && !this.destroyed) {
          this.waiting.unshift(next);
        }
      });
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    const closedError = new Error('Pinned Prisma client pool is closed');
    while (this.waiting.length > 0) {
      const waiter = this.waiting.shift();
      waiter?.reject(closedError);
    }
    await Promise.all(
      this.all.map(async (leased) => {
        try {
          await leased.client.$disconnect();
        } catch (error) {
          this.logger.error(
            'Disconnecting a pinned Prisma client failed',
            error instanceof Error ? error.stack : String(error),
          );
        }
      }),
    );
    this.all.length = 0;
    this.idle.length = 0;
  }

  private async create(): Promise<PinnedPrismaClient<T>> {
    this.pendingCreates += 1;
    try {
      const client = this.options.createClient();
      await client.$connect();
      if (this.destroyed) {
        await client.$disconnect().catch(() => undefined);
        throw new Error('Pinned Prisma client pool is closed');
      }
      const leased: PinnedPrismaClient<T> = { client };
      this.all.push(leased);
      this.logger.log(
        `Pinned Prisma client created (${this.all.length}/${this.max})`,
      );
      return leased;
    } finally {
      this.pendingCreates -= 1;
    }
  }
}
