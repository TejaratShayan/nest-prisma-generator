# Changelog

## 0.1.4

### Bug fixes and test hardening

- Fix `PinnedPrismaClientPool` concurrent burst cap race, shutdown waiter/in-flight client leaks, duplicate `release()`, and timed-out waiter replacement leaks.
- Fix PostgreSQL migration `UP_ORDER`/`ROLLBACK_ORDER` so `DROP` runs before `CREATE` when modifying constraints/indexes, detect named FK and unique constraint modifications in `ConstraintDiffer`, and align unnamed index/FK rollback names.
- Escape single-quoted SQL literals in column defaults and enum generators, guard `autoincrement` in `AlterColumnDefaultSqlGenerator`, neutralize `*/` in rollback comment blocks, and fix `DropTableSqlGenerator` `public` schema qualification.
- Support Prisma list/array column types and `@map` (`dbName`) in schema parser/field mapper, and use strict equality in `defaultEquals`.
- Fix Prisma/trigger generator implicit FK and `softDelete` deduplication, PK-only history `DO NOTHING`, string default escaping, `uniqueWhere` on relation FKs, deterministic directory sorting, `BaseSeeder` `bigint` idempotency keys, parser validation, and `pg-executor` cleanup.
- Expanded automated test suite from 212 to 257 tests.

## 0.1.3

- Link the full GitHub Wiki, API reference, architecture and implementation scenarios from the npm README.
- Documentation-only release; runtime code unchanged. The Wiki reference signatures describe the preceding runtime-identical version.

## 0.1.2

### Documentation and packaging

- Complete npm README with installation, configuration, integration examples, API behavior, troubleshooting and known limitations.
- Added package discovery metadata, changelog and contribution guidance.
- Added links to the combined NestJS integration guide. No runtime source changes.

## 0.1.1

- Initial supported public npm release with MIT license.
- Generic example and test-fixture cleanup; GitHub CI and release preparation.

The 0.0.0-stage version is an npm staging placeholder, not a functional release.
