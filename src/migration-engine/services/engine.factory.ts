import {
  AddColumnSqlGenerator,
  AlterColumnDefaultSqlGenerator,
  AlterColumnNullabilitySqlGenerator,
  AlterColumnTypeSqlGenerator,
  AlterEnumAddValueSqlGenerator,
  CreateEnumSqlGenerator,
  CreateForeignKeySqlGenerator,
  CreateIndexSqlGenerator,
  CreatePrimaryKeySqlGenerator,
  CreateTableSqlGenerator,
  CreateUniqueConstraintSqlGenerator,
  DropColumnSqlGenerator,
  DropEnumSqlGenerator,
  DropForeignKeySqlGenerator,
  DropIndexSqlGenerator,
  DropPrimaryKeySqlGenerator,
  DropTableSqlGenerator,
  DropUniqueConstraintSqlGenerator,
  PostgresSqlGenerator,
} from '../generators';
import { PrismaSchemaParser } from '../parser';

/**
 * The engine's wiring, in one place so the CLI and the tests build the SAME thing.
 *
 * Every operation kind the differ can emit, mapped to the generator that renders it.
 *
 * It lives on its own so the tests use the SAME wiring the CLI does. An operation registered here
 * but missing from a test's own copy — or the other way round — would let "the differ emits an
 * operation nobody renders" through, which is a failure mode this engine has the shape for.
 */
export function createSqlGenerator(): PostgresSqlGenerator {
  const sqlGenerator = new PostgresSqlGenerator();

  sqlGenerator.register('create_table', new CreateTableSqlGenerator());
  sqlGenerator.register('drop_table', new DropTableSqlGenerator());
  sqlGenerator.register('add_column', new AddColumnSqlGenerator());
  sqlGenerator.register('drop_column', new DropColumnSqlGenerator());
  sqlGenerator.register('alter_column_type', new AlterColumnTypeSqlGenerator());
  sqlGenerator.register(
    'alter_column_nullability',
    new AlterColumnNullabilitySqlGenerator(),
  );
  sqlGenerator.register(
    'alter_column_default',
    new AlterColumnDefaultSqlGenerator(),
  );
  sqlGenerator.register('create_enum', new CreateEnumSqlGenerator());
  sqlGenerator.register('drop_enum', new DropEnumSqlGenerator());
  sqlGenerator.register(
    'alter_enum_add_value',
    new AlterEnumAddValueSqlGenerator(),
  );
  sqlGenerator.register('create_index', new CreateIndexSqlGenerator());
  sqlGenerator.register('drop_index', new DropIndexSqlGenerator());
  sqlGenerator.register(
    'create_primary_key',
    new CreatePrimaryKeySqlGenerator(),
  );
  sqlGenerator.register('drop_primary_key', new DropPrimaryKeySqlGenerator());
  sqlGenerator.register(
    'create_foreign_key',
    new CreateForeignKeySqlGenerator(),
  );
  sqlGenerator.register('drop_foreign_key', new DropForeignKeySqlGenerator());
  sqlGenerator.register(
    'create_unique_constraint',
    new CreateUniqueConstraintSqlGenerator(),
  );
  sqlGenerator.register(
    'drop_unique_constraint',
    new DropUniqueConstraintSqlGenerator(),
  );

  return sqlGenerator;
}

/**
 * The parser, configured the way the CLI configures it. A test that builds its own would read
 * enums into the `public` schema and quietly disagree with the real migration.
 */
export function createParser(defaultSchema: string): PrismaSchemaParser {
  return new PrismaSchemaParser({ defaultSchema });
}
