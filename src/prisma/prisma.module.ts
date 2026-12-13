import { DynamicModule, Module, ModuleMetadata, OnModuleDestroy } from '@nestjs/common';
import type { PrismaPg } from '@prisma/adapter-pg';
import * as path from 'node:path';
import { PrismaGenerator } from '../prisma.generator';
import { generateSchema } from '../generate-schema';
import { makeCreateMigrationCommand } from '../migration-engine/services/dependency-container';
import { applyMigrations, executeSqlFile } from '../migration-engine/pg-executor';
import { createSeeder } from '../seeder/create-seeder';
import { runSeeders, SeederRunnerClient } from '../seeder/run-seeder';
import { nestInfraPrismaAdapter } from './prisma-adapter';
import { PinnedClient, PinnedPoolOptions, PinnedPrismaClientPool } from './pinned-prisma-client.pool';
import { transactionContext } from './transaction-context';

export const NEST_INFRA_PRISMA_OPTIONS = Symbol('NEST_INFRA_PRISMA_OPTIONS');
export const NEST_INFRA_PRISMA_CLIENT = Symbol('NEST_INFRA_PRISMA_CLIENT');
export const NEST_INFRA_TRANSACTION_CONTEXT = Symbol('NEST_INFRA_TRANSACTION_CONTEXT');

export interface NestInfraPrismaModuleOptions<T extends PinnedClient = PinnedClient> {
  schema: string;
  connectionString: string;
  createClient: (adapter: PrismaPg) => T;
  projectDir?: string;
  schemasDir?: string;
  schemaFile?: string;
  seedersDir?: string;
  poolMax?: number;
  pinnedPool?: Omit<PinnedPoolOptions<T>, 'createClient'>;
}

export interface NestInfraPrismaModuleAsyncOptions<T extends PinnedClient = PinnedClient> {
  imports?: ModuleMetadata['imports'];
  inject?: any[];
  useFactory: (...args: any[]) => NestInfraPrismaModuleOptions<T> | Promise<NestInfraPrismaModuleOptions<T>>;
}

function validateOptions<T extends PinnedClient>(options: NestInfraPrismaModuleOptions<T>): NestInfraPrismaModuleOptions<T> {
  if (typeof options.schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(options.schema)) throw new Error('A valid PostgreSQL schema is required');
  if (typeof options.connectionString !== 'string' || !options.connectionString) throw new Error('A PostgreSQL connection string is required');
  const url = new URL(options.connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('A PostgreSQL connection string is required');
  if (typeof options.createClient !== 'function') throw new Error('A consumer-generated Prisma client factory is required');
  if (options.poolMax !== undefined && (!Number.isSafeInteger(options.poolMax) || options.poolMax < 1)) throw new Error('Invalid poolMax');
  return { ...options };
}

/** The schema in configuration controls both ORM queries and raw SQL search_path. */
export function createConfiguredPrismaAdapter(options: Pick<NestInfraPrismaModuleOptions, 'schema' | 'connectionString'>, max?: number): PrismaPg {
  if (typeof options.schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(options.schema)) throw new Error('A valid PostgreSQL schema is required');
  const url = new URL(options.connectionString);
  url.searchParams.delete('schema');
  const existing = url.searchParams.get('options') ?? '';
  url.searchParams.set('options', (existing + ' -c search_path=' + options.schema).trim());
  return nestInfraPrismaAdapter({ connectionString: url.toString(), ...(max === undefined ? {} : { max }) }, options.schema);
}

/** Explicit maintenance commands; importing the Nest module never generates or migrates a database. */
export class NestInfraPrismaTools {
  readonly projectDir: string;
  readonly schemasDir: string;
  readonly schemaFile: string;
  readonly seedersDir: string;
  constructor(private readonly options: NestInfraPrismaModuleOptions) {
    this.projectDir = path.resolve(options.projectDir ?? process.cwd());
    this.schemasDir = path.resolve(this.projectDir, options.schemasDir ?? 'tools/schemas');
    this.schemaFile = path.resolve(this.projectDir, options.schemaFile ?? 'src/infrastructure/prisma/schema.prisma');
    this.seedersDir = path.resolve(this.projectDir, options.seedersDir ?? 'prisma/seeder');
  }
  get schema(): string { return this.options.schema; }
  generateSchema(): string {
    return generateSchema({ schema: this.schema, schemasDir: this.schemasDir, output: this.schemaFile });
  }
  generator(): PrismaGenerator { return new PrismaGenerator({ schema: this.schema, schemasDir: this.schemasDir }); }
  createMigration(name?: string) {
    return makeCreateMigrationCommand(this.projectDir, this.schema, this.schemasDir, this.schemaFile).execute(name);
  }
  applyMigrations() { return applyMigrations(this.projectDir, this.options.connectionString, this.schema); }
  executeSqlFile(file: string) { return executeSqlFile(path.resolve(this.projectDir, file), this.options.connectionString, this.schema); }
  createSeeder(name: string) { return createSeeder(this.seedersDir, name, this.schema); }
  runSeeders(client: SeederRunnerClient, requested: string[] = []) {
    return runSeeders(client, this.seedersDir, this.schema, requested);
  }
}

class ClientLifecycle implements OnModuleDestroy {
  constructor(private readonly client: PinnedClient) {}
  async onModuleDestroy() { await this.client.$disconnect(); }
}

@Module({})
export class NestInfraPrismaModule {
  static forRoot<T extends PinnedClient>(options: NestInfraPrismaModuleOptions<T>): DynamicModule {
    return this.register({ provide: NEST_INFRA_PRISMA_OPTIONS, useValue: validateOptions(options) });
  }

  static forRootAsync<T extends PinnedClient>(options: NestInfraPrismaModuleAsyncOptions<T>): DynamicModule {
    return this.register({
      provide: NEST_INFRA_PRISMA_OPTIONS,
      inject: options.inject ?? [],
      useFactory: async (...args: any[]) => validateOptions(await options.useFactory(...args)),
    }, options.imports);
  }

  private static register(optionsProvider: import('@nestjs/common').Provider, imports: ModuleMetadata['imports'] = []): DynamicModule {
    return {
      module: NestInfraPrismaModule,
      global: true,
      imports,
      providers: [
        optionsProvider,
        {
          provide: NEST_INFRA_PRISMA_CLIENT,
          inject: [NEST_INFRA_PRISMA_OPTIONS],
          useFactory: async (options: NestInfraPrismaModuleOptions) => {
            const client = options.createClient(createConfiguredPrismaAdapter(options, options.poolMax));
            try { await client.$connect(); }
            catch (error) { await client.$disconnect().catch(() => undefined); throw error; }
            return client;
          },
        },
        {
          provide: ClientLifecycle,
          inject: [NEST_INFRA_PRISMA_CLIENT],
          useFactory: (client: PinnedClient) => new ClientLifecycle(client),
        },
        {
          provide: PinnedPrismaClientPool,
          inject: [NEST_INFRA_PRISMA_OPTIONS],
          useFactory: (options: NestInfraPrismaModuleOptions) => new PinnedPrismaClientPool({
            ...options.pinnedPool,
            createClient: () => options.createClient(createConfiguredPrismaAdapter(options, 1)),
          }),
        },
        {
          provide: NestInfraPrismaTools,
          inject: [NEST_INFRA_PRISMA_OPTIONS],
          useFactory: (options: NestInfraPrismaModuleOptions) => new NestInfraPrismaTools(options),
        },
        { provide: NEST_INFRA_TRANSACTION_CONTEXT, useValue: transactionContext },
      ],
      exports: [NEST_INFRA_PRISMA_OPTIONS, NEST_INFRA_PRISMA_CLIENT, PinnedPrismaClientPool, NestInfraPrismaTools, NEST_INFRA_TRANSACTION_CONTEXT],
    };
  }
}
