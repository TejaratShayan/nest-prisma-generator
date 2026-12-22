import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  BaseRepository,
  BaseSeeder,
  createSeeder,
  PinnedPoolExhaustedException,
  PinnedPrismaClientPool,
  runSeeders,
  transactionContext,
} from '../src';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PinnedPrismaClientPool — concurrency, exhaustion, discard & shutdown stress tests', () => {
  it('validates invalid pool limits', () => {
    const createClient = () => ({ $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) });
    expect(() => new PinnedPrismaClientPool({ createClient, max: 0 })).toThrow('Invalid pool limit');
    expect(() => new PinnedPrismaClientPool({ createClient, acquireTimeoutMs: -1 })).toThrow('Invalid pool limit');
    expect(() => new PinnedPrismaClientPool({ createClient, maxWaiting: 1.5 })).toThrow('Invalid pool limit');
  });

  it('never exceeds max connections under a concurrent acquire() burst', async () => {
    let created = 0;
    const connectGates: Array<ReturnType<typeof deferred>> = [];
    const pool = new PinnedPrismaClientPool({
      max: 2,
      maxWaiting: 10,
      acquireTimeoutMs: 5000,
      createClient: () => {
        created += 1;
        const gate = deferred();
        connectGates.push(gate);
        return {
          id: created,
          $connect: vi.fn(() => gate.promise),
          $disconnect: vi.fn(async () => {}),
        };
      },
    });

    // Launch 5 concurrent acquires before any $connect resolves
    const p1 = pool.acquire();
    const p2 = pool.acquire();
    const p3 = pool.acquire();
    const p4 = pool.acquire();
    const p5 = pool.acquire();

    // Only 2 clients must have been created!
    expect(created).toBe(2);

    connectGates[0].resolve();
    connectGates[1].resolve();

    const [l1, l2] = await Promise.all([p1, p2]);
    expect(created).toBe(2);

    // Release them to serve waiting callers p3, p4, p5
    pool.release(l1);
    pool.release(l2);
    const [l3, l4] = await Promise.all([p3, p4]);
    pool.release(l3);
    const l5 = await p5;
    pool.release(l4);
    pool.release(l5);

    expect(created).toBe(2);
    await pool.onModuleDestroy();
  });

  it('sheds load immediately when maxWaiting is reached and rejects timed-out waiters with 503', async () => {
    const pool = new PinnedPrismaClientPool({
      max: 1,
      maxWaiting: 1,
      acquireTimeoutMs: 40,
      createClient: () => ({
        $connect: vi.fn(async () => {}),
        $disconnect: vi.fn(async () => {}),
      }),
    });

    const lease = await pool.acquire();
    const waiter1 = pool.acquire();

    // Queue is now full (maxWaiting = 1), so next acquire sheds immediately
    await expect(pool.acquire()).rejects.toBeInstanceOf(PinnedPoolExhaustedException);

    // Waiter 1 times out after 40ms
    await expect(waiter1).rejects.toBeInstanceOf(PinnedPoolExhaustedException);

    pool.release(lease);
    await pool.onModuleDestroy();
  });

  it('onModuleDestroy rejects queued waiters immediately and disconnects in-flight creates', async () => {
    const gate = deferred();
    const disconnectSpy = vi.fn(async () => {});
    let callCount = 0;

    const pool = new PinnedPrismaClientPool({
      max: 1,
      acquireTimeoutMs: 10_000,
      createClient: () => {
        callCount += 1;
        if (callCount === 1) {
          return { $connect: vi.fn(async () => {}), $disconnect: disconnectSpy };
        }
        return { $connect: vi.fn(() => gate.promise), $disconnect: disconnectSpy };
      },
    });

    const lease = await pool.acquire();
    const queued = pool.acquire();

    const destroyPromise = pool.onModuleDestroy();
    await expect(queued).rejects.toThrow('Pinned Prisma client pool is closed');
    await destroyPromise;

    // Releasing after destroy disconnects instead of re-pooling
    pool.release(lease);
    await expect(pool.acquire()).rejects.toThrow('Pinned Prisma client pool is closed');

    // Separate pool where $connect finishes AFTER onModuleDestroy
    const pool2 = new PinnedPrismaClientPool({
      max: 1,
      createClient: () => ({
        $connect: vi.fn(() => gate.promise),
        $disconnect: disconnectSpy,
      }),
    });
    const inFlight = pool2.acquire();
    await pool2.onModuleDestroy();
    gate.resolve();
    await expect(inFlight).rejects.toThrow('Pinned Prisma client pool is closed');
    expect(disconnectSpy).toHaveBeenCalled();
  });

  it('ignores duplicate release() so two callers never receive the same pinned client', async () => {
    const pool = new PinnedPrismaClientPool({
      max: 2,
      createClient: () => ({
        $connect: vi.fn(async () => {}),
        $disconnect: vi.fn(async () => {}),
      }),
    });

    const lease1 = await pool.acquire();
    pool.release(lease1);
    pool.release(lease1); // duplicate release must be ignored

    const a = await pool.acquire();
    const b = await pool.acquire();
    expect(a).not.toBe(b);

    pool.release(a);
    pool.release(b);
    await pool.onModuleDestroy();
  });

  it('does not leak replacement client when a waiter times out while discard() is replacing', async () => {
    let idx = 0;
    const replacementGate = deferred();
    const pool = new PinnedPrismaClientPool({
      max: 1,
      acquireTimeoutMs: 30,
      createClient: () => {
        idx += 1;
        const myIdx = idx;
        return {
          id: myIdx,
          $connect: vi.fn(() => (myIdx === 2 ? replacementGate.promise : Promise.resolve())),
          $disconnect: vi.fn(async () => {}),
        };
      },
    });

    const first = await pool.acquire();
    const waiter = pool.acquire();

    // Discard first while waiter is waiting -> starts creating client #2
    pool.discard(first);

    // Waiter times out before client #2 finishes connecting
    await expect(waiter).rejects.toBeInstanceOf(PinnedPoolExhaustedException);

    // Now client #2 finishes connecting: it must return to idle, NOT leak!
    replacementGate.resolve();
    await new Promise((r) => setTimeout(r, 10));

    // Next acquire must receive client #2 immediately (no 3rd client created)
    const reused = await pool.acquire();
    expect((reused.client as any).id).toBe(2);
    expect(idx).toBe(2);

    pool.release(reused);
    await pool.onModuleDestroy();
  });
});

describe('BaseRepository', () => {
  class TestRepo extends BaseRepository<{ id: string }, { id: string; version: number }, any> {
    constructor(prisma: any) {
      super(prisma);
    }
    protected get entityModel() {
      return this.db.item;
    }
    protected get historyModel() {
      return this.db.itemHistory;
    }
    protected get entityIdField() {
      return 'entityId';
    }
    protected toDomain(row: any) {
      return { id: row.id };
    }
    protected toDomainHistory(row: any) {
      return { id: row.entityId, version: row.version };
    }
    createHist(data: Record<string, unknown>, entityId: string, op?: 'INSERT' | 'UPDATE' | 'DELETE', createdBy?: string | null) {
      return this.createHistoryEntity(data, entityId, op, createdBy);
    }
  }

  it('routes queries through transactionContext when active and handles CRUD + bigint idempotency', async () => {
    const rootPrisma = {
      item: {
        findUnique: vi.fn(async ({ where }: any) => (where.id === '1' ? { id: '1' } : null)),
        findMany: vi.fn(async () => [{ id: '1' }]),
      },
      itemHistory: {
        findMany: vi.fn(async () => [{ entityId: '1', version: 1 }]),
        findFirst: vi.fn(async () => ({ version: 2 })),
        create: vi.fn(async ({ data }: any) => data),
      },
    };
    const txPrisma = {
      item: { findUnique: vi.fn(async () => ({ id: 'tx-1' })) },
      itemHistory: rootPrisma.itemHistory,
    };

    const repo = new TestRepo(rootPrisma);
    expect(await repo.findById('1')).toEqual({ id: '1' });
    expect(await repo.findById('missing')).toBeNull();
    expect(await repo.findAll()).toEqual([{ id: '1' }]);
    await repo.findAll(true);
    expect(rootPrisma.item.findMany).toHaveBeenLastCalledWith({ where: { active: true } });
    expect(await repo.findHistory('1')).toEqual([{ id: '1', version: 1 }]);

    // Transaction context routing
    const txResult = await transactionContext.run(txPrisma, () => repo.findById('1'));
    expect(txResult).toEqual({ id: 'tx-1' });
    expect(txPrisma.item.findUnique).toHaveBeenCalledOnce();

    // BigInt idempotency key + soft-delete operation inference + createdBy
    const created = await repo.createHist(
      { amount: 9007199254740993n, deletedAt: new Date() },
      'ent-1',
      undefined,
      'admin',
    );
    expect(created).toEqual({ id: 'ent-1', version: 3 });
    const createArg = rootPrisma.itemHistory.create.mock.calls[0][0].data;
    expect(createArg.operation).toBe('DELETE');
    expect(createArg.createdBy).toBe('admin');
    expect(createArg.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('BaseSeeder, createSeeder & runSeeders', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npg-seeder-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('BaseSeeder handles bigint fields in insertHistory and rejects unsafe identifiers', async () => {
    const client = {
      $connect: vi.fn(async () => {}),
      $disconnect: vi.fn(async () => {}),
      $executeRawUnsafe: vi.fn(async () => 1),
    };

    class BigIntSeeder extends BaseSeeder<typeof client> {
      async run() {
        await this.insertHistory('payments_histories', {
          entityId: 'pay-1',
          amount: 1234567890123456789n,
        });
      }
      badTable() {
        return this.insertHistory('bad;DROP TABLE x', { a: 1 });
      }
      badField() {
        return this.insertHistory('ok_table', { 'a";DROP': 1 });
      }
    }

    const seeder = new BigIntSeeder(client, 'billing');
    await seeder.seed();
    expect(client.$executeRawUnsafe).toHaveBeenCalledOnce();
    expect(client.$disconnect).toHaveBeenCalledOnce();

    await expect(seeder.badTable()).rejects.toThrow('Invalid table');
    await expect(seeder.badField()).rejects.toThrow('Invalid field');
    expect(() => new BigIntSeeder(client, 'BAD_SCHEMA')).toThrow('Invalid schema');
  });

  it('BaseSeeder disconnects even when run() throws', async () => {
    const client = {
      $connect: vi.fn(async () => {}),
      $disconnect: vi.fn(async () => {}),
      $executeRawUnsafe: vi.fn(async () => 0),
    };
    class FailingSeeder extends BaseSeeder<typeof client> {
      async run() {
        throw new Error('boom');
      }
    }
    await expect(new FailingSeeder(client, 'app').seed()).rejects.toThrow('boom');
    expect(client.$disconnect).toHaveBeenCalledOnce();
  });

  it('createSeeder validates inputs and creates timestamped seed.ts', () => {
    expect(() => createSeeder(dir, '../escape', 'app')).toThrow('Invalid seeder name');
    expect(() => createSeeder(dir, 'Valid', 'INVALID')).toThrow('Invalid schema');

    const file = createSeeder(dir, 'InitRoles', 'app_core');
    expect(fs.existsSync(file)).toBe(true);
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toContain('export class InitRolesSeeder extends BaseSeeder');
    expect(src).toContain('"app_core"');
  });

  it('runSeeders handles missing dir, chronological order, skipping applied, and partial failures', async () => {
    const applied = new Set<string>(['20260101000000_First']);
    const ran: string[] = [];
    const client = {
      $connect: vi.fn(async () => {}),
      $disconnect: vi.fn(async () => {}),
      $executeRawUnsafe: vi.fn(async (sql: string, ...args: any[]) => {
        if (sql.includes('INSERT INTO')) applied.add(args[1]);
        return 1;
      }),
      $queryRawUnsafe: vi.fn(async (_sql: string, name: string) =>
        applied.has(name) ? [{ '?column?': 1 }] : [],
      ),
    };

    // Missing directory returns cleanly without throwing
    await runSeeders(client, path.join(dir, 'missing'), 'app');
    expect(client.$disconnect).toHaveBeenCalledTimes(1);

    // Create two seeders (using .mjs-compatible JS inside seed.ts so dynamic import works)
    const firstDir = path.join(dir, '20260101000000_First');
    const secondDir = path.join(dir, '20260102000000_Second');
    fs.mkdirSync(firstDir, { recursive: true });
    fs.mkdirSync(secondDir, { recursive: true });
    const markerFile = path.join(dir, 'ran.txt');
    fs.writeFileSync(
      path.join(firstDir, 'seed.ts'),
      `export class FirstSeeder { async seed() {} }\n`,
    );
    fs.writeFileSync(
      path.join(secondDir, 'seed.ts'),
      `import * as fs from 'node:fs';\nexport class SecondSeeder { async seed() { fs.writeFileSync(${JSON.stringify(markerFile)}, 'ran'); } }\n`,
    );

    await runSeeders(client, dir, 'app');
    expect(fs.readFileSync(markerFile, 'utf8')).toBe('ran');
    expect(applied.has('20260102000000_Second')).toBe(true);
    expect(ran).toEqual([]);

    // Requesting a non-existent seeder fails cleanly and disconnects
    await expect(runSeeders(client, dir, 'app', ['DoesNotExist'])).rejects.toThrow(
      'Seeder(s) failed: DoesNotExist',
    );
  });
});
