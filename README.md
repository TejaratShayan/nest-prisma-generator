# Nest Infra Prisma Generator

Private shared NestJS/Prisma database infrastructure.

## NestJS integration

Import once per application, using the application's generated Prisma client:

```ts
import { NestInfraPrismaModule } from '@nest-infra/prisma-generator';
import { PrismaClient } from '@prisma/client';

NestInfraPrismaModule.forRoot({
  schema: 'gateway',
  connectionString: process.env.DB_URI!,
  createClient: adapter => new PrismaClient({ adapter }),
  schemasDir: 'tools/schemas',
  schemaFile: 'src/infrastructure/prisma/schema.prisma',
});
```

For an injected configuration service use `forRootAsync({ imports, inject, useFactory })` with the same options. No default PostgreSQL schema is assumed. The selected schema is passed to the Prisma pg adapter and the raw SQL search path, including pinned clients (one connection per client). The generated client must correspond to the schema that the consumer generated; Prisma model @@schema mappings are compiled into that client and cannot be changed by Nest configuration alone.

Inject `NEST_INFRA_PRISMA_CLIENT` with the generated client type. `PinnedPrismaClientPool`, `NEST_INFRA_TRANSACTION_CONTEXT` and `NestInfraPrismaTools` are exported. Pass the same exported `transactionContext` to Workflow's transaction manager, and configure the history step resolver with Workflow's `currentWorkflowStep`. Register the module only once per application: the shared transaction context is not designed for multiple independent database registrations.

The module connects the primary client during initialization and disconnects on shutdown. It does not generate files, apply migrations, or run seeders at startup. Use the configured `NestInfraPrismaTools` methods explicitly: generateSchema, generator, createMigration, applyMigrations, executeSqlFile, createSeeder and runSeeders. The seeder runner takes its own consumer-provided client. Generated seeder templates reference a consumer-owned client factory at prisma/seeder/prisma-client.ts and pass the configured schema to BaseSeeder.

## Standalone build-time commands

```sh
npx nest-prisma-generator tools/schemas src/infrastructure/prisma/schema.prisma gateway
npx prisma generate --schema=src/infrastructure/prisma/schema.prisma
```

Set NEST_INFRA_DB_SCHEMA explicitly before invoking nest-create-migration. Use the same schema for code generation and runtime configuration. For TypeScript descriptors import defineEntity and types from @nest-infra/prisma-generator; use tsx when loading TypeScript descriptors programmatically. The generator supports JSON and TS descriptors, history models/triggers, versioning, enums, relations, indexes and custom .base-history.json. All schema-dependent maintenance APIs require explicit schema input.

## Development

```sh
npm ci
npm run build
npm test
npm pack
```

Local only; the package is private until a private package registry is configured. Real PostgreSQL migrations, rollback, runtime connection behavior and consumer installation still need verification before adoption. The legacy Application-specific migration script is intentionally not included.


## Distribution status

This package is prepared for private source hosting. Registry publication and an open-source license require separate approval. The package scope is provisional.


## Continuous integration

GitHub Actions runs on pushes to main, pull requests targeting main, and manual dispatch. The workflow installs locked dependencies, type-checks, tests, builds and uploads the npm tarball as a seven-day artifact. It does not publish to any registry.


## License and releases

MIT (c) TejaratShayan. The npm package is configured for public publication. See [LICENSE](LICENSE).

Publishing uses the publish.yml GitHub Actions workflow and npm Trusted Publishing (OIDC). Set up the npm organization and authorize this exact repository and workflow before publishing. If the registry requires initial interactive publication, build and test the package and publish it from an authorized npm account first. No npm write token is stored in this repository. Releases must use a tag matching the package version; the workflow may also be run manually from main. Do not republish an existing npm version.
