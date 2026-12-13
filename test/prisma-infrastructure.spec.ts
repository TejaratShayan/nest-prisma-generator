import { PinnedPrismaClientPool, BaseSeeder, transactionContext, historyAuditFields, configureHistoryStepResolver } from '../src';
describe('shared Prisma infrastructure', () => {
  it('leases and reuses a client', async () => {
    const client = {$connect: vi.fn(async()=>{}),$disconnect:vi.fn(async()=>{})};
    const pool = new PinnedPrismaClientPool({createClient:()=>client,max:1});
    const lease = await pool.acquire();
    pool.release(lease);
    expect(await pool.acquire()).toBe(lease);
    await pool.onModuleDestroy();
    expect(client.$disconnect).toHaveBeenCalledOnce();
  });
  it('retains host workflow context for history auditing', () => {
    configureHistoryStepResolver(()=>({workflowKey:'pay',stepKey:'record'}));
    try {
      expect(historyAuditFields({previousVersion:1,data:{},fallbackFuncName:'Repo'})).toEqual({funcName:'pay/record',operation:'UPDATE'});
    } finally { configureHistoryStepResolver(()=>undefined); }
  });
  it('connects and disconnects a consumer-owned seeder client', async () => {
    const client = {$connect:vi.fn(async()=>{}),$disconnect:vi.fn(async()=>{}),$executeRawUnsafe:vi.fn(async()=>1)};
    class DemoSeeder extends BaseSeeder<typeof client> {
      async run(){await this.insertHistory('demo_histories',{entityId:'demo',amount:1});}
    }
    await new DemoSeeder(client,'demo').seed();
    expect(client.$executeRawUnsafe.mock.calls[0]?.[0]).toContain('INSERT INTO "demo"."demo_histories"');
    expect(client.$disconnect).toHaveBeenCalledOnce();
  });
});