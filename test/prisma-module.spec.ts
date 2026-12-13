import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  NestInfraPrismaModule, NestInfraPrismaTools, NEST_INFRA_PRISMA_OPTIONS, NEST_INFRA_PRISMA_CLIENT,
  NEST_INFRA_TRANSACTION_CONTEXT, transactionContext, PinnedPrismaClientPool, PrismaGenerator,
} from '../src';

function fakeClient() {
  return { $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) };
}
const base = { connectionString: 'postgresql://user:pass@localhost:5432/test?schema=wrong', createClient: vi.fn(() => fakeClient()) };

describe('NestInfraPrismaModule', () => {
  it('requires an explicit valid schema before creating a client', () => {
    expect(() => NestInfraPrismaModule.forRoot({ ...base, schema: '' })).toThrow('schema');
    expect(() => NestInfraPrismaModule.forRoot({ ...base, schema: 'x;drop' })).toThrow('schema');
    expect(() => new PrismaGenerator({ schema: undefined as never })).toThrow('schema');
  });

  it.each(['gateway', 'example_app'])('uses the configured schema %s for generation and migration', async schema => {
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-prisma-module-'));
    const createClient = vi.fn(() => fakeClient());
    const module = await Test.createTestingModule({ imports: [NestInfraPrismaModule.forRoot({
      ...base, schema, projectDir, createClient,
    })] }).compile();
    try {
      const tools = module.get(NestInfraPrismaTools);
      expect(module.get(NEST_INFRA_PRISMA_OPTIONS).schema).toBe(schema);
      expect(module.get(NEST_INFRA_TRANSACTION_CONTEXT)).toBe(transactionContext);
      expect(module.get(NEST_INFRA_PRISMA_CLIENT).$connect).toHaveBeenCalledOnce();
      fs.mkdirSync(tools.schemasDir, { recursive: true });
      fs.writeFileSync(path.join(tools.schemasDir, 'invoice.json'), JSON.stringify({
        name:'Invoice', table:'invoices',
        fields:[{name:'id',type:'uuid',primary:true},{name:'version',type:'int'}],
        options:{history:true},
      }));
      expect(tools.generateSchema()).toContain('@@schema("' + schema + '")');
      const migration = await tools.createMigration('initial');
      const sql = fs.readFileSync(path.join(migration.migrationDir!, 'migration.sql'), 'utf8');
      expect(sql).toContain('CREATE TABLE "' + schema + '"."invoices"');
      if (schema !== 'gateway') expect(sql).not.toContain('gateway.');
      const pool = module.get(PinnedPrismaClientPool);
      const lease = await pool.acquire();
      expect(lease.client.$connect).toHaveBeenCalledOnce();
      expect(createClient).toHaveBeenCalledTimes(2);
      pool.release(lease);
      expect(fs.readFileSync(tools.createSeeder('Demo'), 'utf8')).toContain(JSON.stringify(schema));
    } finally {
      await module.close();
      expect(createClient.mock.results[0].value.$disconnect).toHaveBeenCalledOnce();
      fs.rmSync(projectDir,{recursive:true,force:true});
    }
  });

  it('supports injected asynchronous configuration', async () => {
    const CONFIG = Symbol('config');
    @Module({ providers:[{provide:CONFIG,useValue:'example_app'}], exports:[CONFIG] })
    class ConfigModule {}
    const module = await Test.createTestingModule({ imports:[NestInfraPrismaModule.forRootAsync({
      imports:[ConfigModule], inject:[CONFIG],
      useFactory: async (schema:string) => ({...base, schema}),
    })] }).compile();
    try { expect(module.get(NestInfraPrismaTools).schema).toBe('example_app'); }
    finally { await module.close(); }
  });
});
