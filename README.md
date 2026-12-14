# Nest Infra Prisma Generator

[![npm](https://img.shields.io/npm/v/@nest-infra/prisma-generator)](https://www.npmjs.com/package/@nest-infra/prisma-generator) [![CI](https://github.com/TejaratShayan/nest-prisma-generator/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TejaratShayan/nest-prisma-generator/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/LICENSE)

Descriptor-driven Prisma schema generation, PostgreSQL migrations, history/versioning, seeders, repositories and NestJS database infrastructure.

**Version documented:** 0.1.3. [Combined NestJS integration guide](https://github.com/TejaratShayan/nest-workflow/blob/main/docs/integration.md).


## Documentation

- [Complete Wiki](https://github.com/TejaratShayan/nest-prisma-generator/wiki)
- [Public API reference](https://github.com/TejaratShayan/nest-prisma-generator/wiki/API-Index)
- [Architecture and internals](https://github.com/TejaratShayan/nest-prisma-generator/wiki/Deep-Dive)
- [Implementation scenarios](https://github.com/TejaratShayan/nest-prisma-generator/wiki/Implementation-Scenarios)

## Contents

- [1. Install](#1-install)
- [2. Recommended project layout](#2-recommended-project-layout)
- [3. Define an entity](#3-define-an-entity)
- [4. Generate the Prisma schema and client](#4-generate-the-prisma-schema-and-client)
- [5. Generate and apply migrations](#5-generate-and-apply-migrations)
- [6. Register the NestJS runtime](#6-register-the-nestjs-runtime)
- [7. History and versioning](#7-history-and-versioning)
- [8. Seeders and maintenance](#8-seeders-and-maintenance)
- [9. Production checklist and limitations](#9-production-checklist-and-limitations)
- [Development](#development)

## 1. Install

```bash
npm install @nest-infra/prisma-generator@0.1.3 @prisma/client@7.10.0
npm install -D prisma@7.10.0
```

Node.js >=24.21.0 <25; NestJS 11 or 12; PostgreSQL; reflect-metadata and RxJS. The package pins the Prisma PostgreSQL adapter, client and internals to 7.10.0. Keep the consumer's Prisma CLI and client aligned. A running database is needed for runtime connections and applying migrations, not for rendering descriptor files.

## 2. Recommended project layout

```text
tools/schemas/
  document.entity.ts
src/infrastructure/prisma/
  schema.prisma          # generated
prisma/
  migrations/            # generated SQL + snapshots; version control
  seeder/
    prisma-client.ts     # consumer-owned client factory
    <timestamp>_Example/
      seed.ts
prisma.config.ts         # consumer-owned CLI configuration
```

The descriptors are the source of truth. Do not edit the generated schema manually and then expect those edits to survive regeneration.

## 3. Define an entity

```ts
// tools/schemas/document.entity.ts
import { defineEntity } from '@nest-infra/prisma-generator';

export default defineEntity({
  name: 'Document',
  table: 'documents',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'version', type: 'int' },
    { name: 'title', type: 'string', length: 200 },
    { name: 'amount', type: 'decimal', precision: 18, scale: 4 },
    { name: 'deletedAt', type: 'datetime', nullable: true },
  ],
  options: { history: true },
  uniqueWhere: [{
    fields: ['title'],
    where: '"deletedAt" IS NULL',
  }],
});
```

JSON descriptors with the same object structure also work. The loader reads top-level .json and .entity.ts files (TS wins for a duplicate entity name); dot-prefixed files are excluded from normal entity loading. Use trusted descriptor files: TS descriptors execute as code. The loader checks name, table and fields; it is not an exhaustive schema validator.

### Descriptor reference

| Property | Meaning |
|---|---|
| name, table, fields | Required model name, SQL table name and field list. |
| fields[].name/type | string, text, boolean, int, bigint, float, decimal, uuid, date, datetime, json, enum. |
| primary, unique, nullable, index | Field constraints. |
| default | uuid, now, autoincrement, literal string/number/boolean; inspect generated schema. |
| length, precision, scale, enumName | Type-specific arguments. |
| enums | Array of {name, values}. |
| relations | name, target, type (one-to-one, one-to-many, many-to-one, many-to-many), optional foreignKey, foreignKeyType, mappedBy, inversedBy, onDelete/onUpdate. |
| unique, options.uniqueFields | Composite unique field arrays. |
| uniqueWhere | Partial unique index descriptors with fields, raw SQL where, optional name. |
| options | timestamps, softDelete, history, schema, uniqueFields. |

A partial unique index is created by the migration engine, not exposed as a Prisma findUnique selector. Predicates are trusted SQL using database column names; never concatenate untrusted input. Inspect names and field mappings, particularly for relations and custom indexes. PostgreSQL identifiers must be valid; the configured schema is a lower-case SQL identifier of at most 63 characters.

## 4. Generate the Prisma schema and client

```bash
npx nest-prisma-generator tools/schemas src/infrastructure/prisma/schema.prisma example_app
npx prisma generate --schema=src/infrastructure/prisma/schema.prisma
```

The generator emits PostgreSQL datasource schemas and model @@schema mappings, enums and history models when enabled. The consumer's Prisma CLI config supplies its database URL; keep credentials in the environment. For Prisma 7, a typical config is:

```ts
// prisma.config.ts (consumer-owned)
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'src/infrastructure/prisma/schema.prisma',
  datasource: { url: env('DATABASE_URL') },
});
```

Set DATABASE_URL before invoking Prisma commands. The generated schema uses prisma-client-js; import the generated PrismaClient from @prisma/client. Always generate for the same PostgreSQL schema you use in Nest. The runtime cannot change compiled @@schema mappings.

Programmatic generation:

```ts
import { generateSchema } from '@nest-infra/prisma-generator';

generateSchema({
  schema: 'example_app',
  schemasDir: 'tools/schemas',
  output: 'src/infrastructure/prisma/schema.prisma',
});
```

For programmatic loading of TS descriptors register tsx/cjs or run the script with tsx. The package CLI already registers its loader.

## 5. Generate and apply migrations

Generate the schema first. The default CLI migration command uses the paths shown in section 2.

```bash
# POSIX shell; set the equivalent environment variable in Windows
export NEST_INFRA_DB_SCHEMA=example_app
npx nest-create-migration create-migration initial
```

Windows CMD: set NEST_INFRA_DB_SCHEMA=example_app before running the same command.

The command compares generated schema against the stored migration snapshot and emits migration SQL, rollback information and history trigger changes. Review the generated migration folder and commit it together with descriptors and schema. For custom paths use NestInfraPrismaTools.createMigration(name) or makeCreateMigrationCommand(projectDir, schema, schemasDir, schemaFile).

Apply only reviewed SQL from a dedicated deployment/migration job:

```ts
// scripts/migrate.ts
import { applyMigrations } from '@nest-infra/prisma-generator';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  await applyMigrations(process.cwd(), url, 'example_app');
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
```

The executor creates the selected schema if missing, sets search_path, walks prisma/migrations in order, applies each migration.sql inside a transaction, and records checksums in _prisma_migrations. Already applied SQL is skipped; edits after application fail by default. Restore the original or create a new migration. Do not enable the legacy checksum re-stamp switch as normal deployment behavior. Do not run multiple migration jobs concurrently; this executor does not supply a distributed migration lock. Use one migration system consistently rather than mixing native Prisma migration bookkeeping with this custom executor without a tested migration strategy.

Rollback SQL must be reviewed and tested on a disposable database before execution. executeSqlFile executes trusted SQL explicitly; it is not a full migration-state rollback coordinator. Destructive migrations need backup/restore and a deployment plan.

## 6. Register the NestJS runtime

```ts
import { Module } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { NestInfraPrismaModule } from '@nest-infra/prisma-generator';

@Module({
  imports: [NestInfraPrismaModule.forRoot({
    schema: 'example_app',
    connectionString: process.env.DATABASE_URL!,
    createClient: adapter => new PrismaClient({ adapter }),
    poolMax: 10,
    pinnedPool: { max: 5, maxWaiting: 20, acquireTimeoutMs: 10000 },
  })],
})
export class DatabaseModule {}
```

Validate environment variables at startup. Register once: the module is global and the shared transaction context is not intended for multiple independent database registrations. For ConfigService or secret-manager injection use forRootAsync({ imports, inject, useFactory }) returning the same options. The module connects the main client and disconnects on shutdown; it never creates migrations, generates files or seeds data during application bootstrap.

Options: schema, connectionString and createClient are required; projectDir, schemasDir, schemaFile and seedersDir set maintenance paths; poolMax controls the main adapter; pinnedPool configures separate single-connection leases. Each pinned client uses one PostgreSQL connection. Default pinned max is 10, acquireTimeoutMs 10000, maxWaiting four times max.

### Inject the client and participate in workflow transactions

```ts
import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  NEST_INFRA_PRISMA_CLIENT, transactionContext,
} from '@nest-infra/prisma-generator';

@Injectable()
export class DocumentRepository {
  constructor(
    @Inject(NEST_INFRA_PRISMA_CLIENT)
    private readonly prisma: PrismaClient,
  ) {}

  private get db(): PrismaClient {
    return (transactionContext.getStore() as PrismaClient | undefined)
      ?? this.prisma;
  }

  findById(id: string) {
    return this.db.document.findUnique({ where: { id } });
  }
}
```

Do not access the primary client directly from within a workflow transaction. Use the same context in every participating repository, and do not cache db outside the execution scope.

BaseRepository<TEntity, THistoryEntity, TClient> provides findById, findAll(activeOnly?), findHistory(entityId), and protected history creation/version helpers. Subclasses supply entityModel, historyModel, entityIdField, toDomain and toDomainHistory using the actual generated Prisma delegates. findAll(activeOnly) assumes an active column when a boolean is passed. Never assume a model has that field. Use the repository's db getter for transaction affinity. Inspect generated models before implementing custom mapping.

## 7. History and versioning

Enable options.history on the descriptor and ensure the required id/version and business fields are defined. Generate main/history models, review the trigger SQL and apply migrations. The package includes history audit helpers, deterministic idempotency keys and a configurable .base-history.json template.

For workflow-aware history:

```ts
import { configureHistoryStepResolver } from '@nest-infra/prisma-generator';
import { currentWorkflowStep } from '@nest-infra/workflow';

configureHistoryStepResolver(currentWorkflowStep);
```

Without a step context, historyAuditFields uses the repository/seeder fallback name. History operations are INSERT, UPDATE and DELETE. For the standard generated history triggers, the history table is the write source and the main table is the current projection; direct main-table writes are refused by the trigger. Insert a complete history record through a repository/seeder that matches the generated schema. Inspect the migration SQL and use the exact generated model fields. Do not write both independently. Verify versions and concurrent updates. The helper is not a general financial idempotency or audit ledger guarantee.

## 8. Seeders and maintenance

Create a template using the exported createSeeder(seedersDir, name, schema) or NestInfraPrismaTools.createSeeder(name). It generates seed.ts importing a consumer-owned prisma/seeder/prisma-client.ts factory. Implement that factory using createConfiguredPrismaAdapter and the generated client. Implement run() in a BaseSeeder subclass, using parameterized SQL for values or Prisma delegates.

```ts
import { BaseSeeder, createConfiguredPrismaAdapter } from '@nest-infra/prisma-generator';
import { PrismaClient } from '@prisma/client';

export function createPrismaClient() {
  return new PrismaClient({
    adapter: createConfiguredPrismaAdapter({
      schema: 'example_app',
      connectionString: process.env.DATABASE_URL!,
    }),
  });
}

// Illustrative seeder; choose deterministic data and idempotent writes.
export class ExampleSeeder extends BaseSeeder<PrismaClient> {
  constructor() { super(createPrismaClient(), 'example_app'); }
  async run(): Promise<void> {
    await this.prisma.$queryRawUnsafe('SELECT 1');
  }
}
```

Run seeders using runSeeders(client, seedersDir, schema, requested?) or the injected NestInfraPrismaTools.runSeeders(client, requested?). Supply a separate client (the runner manages its connection), not a live shared application client. A seeder must export a suitable Seeder class. The runner tracks names/checksums and reports failures; design seeder data to be replay-safe.

NestInfraPrismaTools exposes generateSchema(), generator(), createMigration(name?), applyMigrations(), executeSqlFile(file), createSeeder(name), and runSeeders(client, requested?). CLI commands are for generation; execution is an explicit application/deployment decision.

## 9. Production checklist and limitations

- Use one selected schema consistently, separate least-privilege app and migration roles, parameterize values, and review raw SQL.
- Verify generated schemas with the Prisma CLI; review SQL for partial indexes, foreign keys, history, precision and rollback.
- Test migrations on a disposable PostgreSQL instance; test existing-data upgrades, concurrency and backup restoration.
- Budget primary + pinned connections across every replica. The current pinned pool has a known concurrent-acquire limitation: simultaneous client creation may exceed the configured max. Do not treat max as a hard server-side connection cap until this is addressed; verify under load.
- Use explicit transactions and shared transaction context, and never hold a transaction across a long external call.
- Do not use partial unique constraints as Prisma findUnique inputs.
- This release passed 212 package tests, including descriptor/trigger generation. Real production PostgreSQL migrations, rollback and transaction concurrency are not certified by these tests.

## Development

```bash
npm ci --legacy-peer-deps --ignore-scripts
npm run type-check
npm test
npm run build
npm pack
```

See [descriptor types](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/src/types.ts), [Prisma module](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/src/prisma/prisma.module.ts), [migration engine](https://github.com/TejaratShayan/nest-prisma-generator/tree/main/src/migration-engine/) and [tests](https://github.com/TejaratShayan/nest-prisma-generator/tree/main/test/). MIT [LICENSE](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/LICENSE). CI and npm publication are separate workflows.

## Project resources

- [Runnable integration smoke example](https://github.com/TejaratShayan/nest-workflow/blob/main/examples/consumer-smoke.cjs)

- [Changelog](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/CHANGELOG.md)
- [Contributing](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/CONTRIBUTING.md)
- [Report an issue](https://github.com/TejaratShayan/nest-prisma-generator/issues) (include versions and a minimal reproduction; never include private credentials or data).
- [MIT license](https://github.com/TejaratShayan/nest-prisma-generator/blob/main/LICENSE)

The published package has a compiled JavaScript entry point and TypeScript declarations. See the version-specific npm page for exact contents. Documentation releases do not change runtime behavior. The historical 0.0.0-stage placeholder is not a supported release.
