import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  AddColumnOperation,
  AddColumnSqlGenerator,
  AlterColumnDefaultOperation,
  AlterColumnDefaultSqlGenerator,
  AlterEnumAddValueOperation,
  AlterEnumAddValueSqlGenerator,
  autoincrementDefault,
  Column,
  ConstraintDiffer,
  CreateEnumOperation,
  CreateEnumSqlGenerator,
  CreateForeignKeyOperation,
  CreateIndexOperation,
  CreatePrimaryKeyOperation,
  DatabaseDiffer,
  DatabaseEnum,
  DatabaseSchema,
  defaultEquals,
  DropForeignKeyOperation,
  DropIndexOperation,
  DropPrimaryKeyOperation,
  DropTableOperation,
  DropTableSqlGenerator,
  EMPTY_SCHEMA,
  EnumValue,
  ForeignKey,
  ForeignKeyAction,
  Index,
  literalDefault,
  MigrationFileBuilder,
  MigrationTriggerGenerator,
  PrimaryKey,
  PrismaSchemaParser,
  RollbackGenerator,
  scalar,
  ScalarTypeName,
  Schema,
  Table,
  UniqueConstraint,
  createSqlGenerator,
} from '../src';
import { SchemaSerializer } from '../src/migration-engine/services/schema-serializer';

describe('Migration Engine — adversarial ordering, diffing, escaping & rollback tests', () => {
  describe('PostgresSqlGenerator UP & ROLLBACK ordering', () => {
    it('runs DROP INDEX before CREATE INDEX when an index predicate changes', () => {
      const sqlGen = createSqlGenerator();
      const oldIdx = new Index({
        columnNames: ['email'],
        isUnique: true,
        indexName: 'users_email_live_key',
        where: '"deletedAt" IS NULL',
      });
      const newIdx = new Index({
        columnNames: ['email'],
        isUnique: true,
        indexName: 'users_email_live_key',
        where: '"deletedAt" IS NULL AND "active" = true',
      });

      const oldTable = new Table({
        name: 'users',
        logicalName: 'User',
        schemaName: 'app',
        columns: [
          new Column({
            name: 'email',
            columnType: scalar(ScalarTypeName.TEXT),
            isNullable: false,
            isIdentity: false,
            isArray: false,
          }),
        ],
        indexes: [oldIdx],
      });
      const newTable = new Table({
        name: 'users',
        logicalName: 'User',
        schemaName: 'app',
        columns: [...oldTable.columnList],
        indexes: [newIdx],
      });

      const ops = new DatabaseDiffer().diff(
        new DatabaseSchema({ schemas: [new Schema({ name: 'app', tables: [oldTable] })] }),
        new DatabaseSchema({ schemas: [new Schema({ name: 'app', tables: [newTable] })] }),
      );

      const upSql = sqlGen.generateUp(ops);
      expect(upSql.indexOf('DROP INDEX')).toBeGreaterThanOrEqual(0);
      expect(upSql.indexOf('CREATE')).toBeGreaterThan(upSql.indexOf('DROP INDEX'));

      const downOps = new RollbackGenerator().reverse(ops);
      const downSql = sqlGen.generateDown(downOps);
      expect(downSql.indexOf('DROP INDEX')).toBeGreaterThanOrEqual(0);
      expect(downSql.indexOf('CREATE')).toBeGreaterThan(downSql.indexOf('DROP INDEX'));
      expect(downSql).toContain('"deletedAt" IS NULL');
      expect(downSql).not.toContain('"active" = true');
    });

    it('runs DROP PRIMARY KEY before CREATE PRIMARY KEY when PK changes', () => {
      const sqlGen = createSqlGenerator();
      const ops = [
        new DropPrimaryKeyOperation('items', 'items_pkey', 'app'),
        new CreatePrimaryKeyOperation(
          'items',
          new PrimaryKey({ columnNames: ['tenantId', 'id'], constraintName: 'items_pkey' }),
          'app',
        ),
      ];

      const upSql = sqlGen.generateUp(ops);
      expect(upSql.indexOf('DROP CONSTRAINT')).toBeGreaterThanOrEqual(0);
      expect(upSql.indexOf('ADD CONSTRAINT')).toBeGreaterThan(upSql.indexOf('DROP CONSTRAINT'));
    });

    it('detects FK onDelete/onUpdate changes and runs DROP CONSTRAINT before ADD CONSTRAINT', () => {
      const oldFk = new ForeignKey({
        columnNames: ['ownerId'],
        referencedTable: 'owners',
        referencedColumns: ['id'],
        onDelete: ForeignKeyAction.RESTRICT,
        onUpdate: ForeignKeyAction.CASCADE,
        constraintName: 'items_ownerId_fkey',
      });
      const newFk = new ForeignKey({
        columnNames: ['ownerId'],
        referencedTable: 'owners',
        referencedColumns: ['id'],
        onDelete: ForeignKeyAction.CASCADE,
        onUpdate: ForeignKeyAction.CASCADE,
        constraintName: 'items_ownerId_fkey',
      });

      const oldTable = new Table({
        name: 'items',
        logicalName: 'Item',
        schemaName: 'app',
        columns: [],
        foreignKeys: [oldFk],
      });
      const newTable = new Table({
        name: 'items',
        logicalName: 'Item',
        schemaName: 'app',
        columns: [],
        foreignKeys: [newFk],
      });

      const ops = new ConstraintDiffer().diffForeignKeys(oldTable, newTable, 'app');
      expect(ops.map((o) => o.kind)).toEqual(['drop_foreign_key', 'create_foreign_key']);

      const upSql = createSqlGenerator().generateUp(ops);
      expect(upSql.indexOf('DROP CONSTRAINT')).toBeGreaterThanOrEqual(0);
      expect(upSql.indexOf('ADD CONSTRAINT')).toBeGreaterThan(upSql.indexOf('DROP CONSTRAINT'));
      expect(upSql).toContain('ON DELETE CASCADE');
    });

    it('detects named unique constraint column changes and drops before recreating', () => {
      const oldTable = new Table({
        name: 'items',
        logicalName: 'Item',
        schemaName: 'app',
        columns: [],
        uniqueConstraints: [
          new UniqueConstraint({ columnNames: ['slug'], constraintName: 'items_custom_key' }),
        ],
      });
      const newTable = new Table({
        name: 'items',
        logicalName: 'Item',
        schemaName: 'app',
        columns: [],
        uniqueConstraints: [
          new UniqueConstraint({ columnNames: ['tenantId', 'slug'], constraintName: 'items_custom_key' }),
        ],
      });

      const ops = new ConstraintDiffer().diffUniqueConstraints(oldTable, newTable, 'app');
      expect(ops.map((o) => o.kind)).toEqual([
        'drop_unique_constraint',
        'create_unique_constraint',
      ]);

      const upSql = createSqlGenerator().generateUp(ops);
      expect(upSql.indexOf('DROP CONSTRAINT')).toBeLessThan(upSql.indexOf('ADD CONSTRAINT'));
    });
  });

  describe('SQL escaping & edge-case DDL generation', () => {
    it('escapes single quotes in AddColumn, AlterColumnDefault, and Enum SQL generators', () => {
      const col = new Column({
        name: 'greeting',
        columnType: scalar(ScalarTypeName.TEXT),
        isNullable: false,
        defaultValue: literalDefault("O'Brien's"),
        isIdentity: false,
        isArray: false,
      });

      const addSql = new AddColumnSqlGenerator().generate(
        new AddColumnOperation('users', col, 'app'),
      );
      expect(addSql).toContain("DEFAULT 'O''Brien''s'");

      const alterSql = new AlterColumnDefaultSqlGenerator().generate(
        new AlterColumnDefaultOperation(
          'users',
          'greeting',
          literalDefault("it's"),
          undefined,
          'app',
        ),
      );
      expect(alterSql).toContain("SET DEFAULT 'it''s'");

      const createEnumSql = new CreateEnumSqlGenerator().generate(
        new CreateEnumOperation(
          new DatabaseEnum({
            name: 'QuoteEnum',
            values: [new EnumValue({ name: "CAN'T" })],
            schemaName: 'app',
          }),
        ),
      );
      expect(createEnumSql).toBe(`CREATE TYPE "QuoteEnum" AS ENUM ('CAN''T');`);

      const addValSql = new AlterEnumAddValueSqlGenerator().generate(
        new AlterEnumAddValueOperation('QuoteEnum', "WON'T", 'app'),
      );
      expect(addValSql).toBe(`ALTER TYPE "QuoteEnum" ADD VALUE 'WON''T';`);
    });

    it('does not emit broken SET DEFAULT ; when newDefault is autoincrement', () => {
      const gen = new AlterColumnDefaultSqlGenerator();
      expect(
        gen.generate(
          new AlterColumnDefaultOperation('users', 'id', autoincrementDefault(), undefined, 'app'),
        ),
      ).toBe('');

      const dropOnly = gen.generate(
        new AlterColumnDefaultOperation(
          'users',
          'id',
          autoincrementDefault(),
          literalDefault(1),
          'app',
        ),
      );
      expect(dropOnly).toContain('DROP DEFAULT');
      expect(dropOnly).not.toContain('SET DEFAULT');
    });

    it('DropTableSqlGenerator omits public schema prefix and qualifies custom schemas', () => {
      const gen = new DropTableSqlGenerator();
      expect(gen.generate(new DropTableOperation('users', 'public'))).toBe(
        'DROP TABLE IF EXISTS "users";',
      );
      expect(gen.generate(new DropTableOperation('users', 'billing'))).toBe(
        'DROP TABLE IF EXISTS "billing"."users";',
      );
    });
  });

  describe('PrismaSchemaParser — array columns and @map dbName', () => {
    it('parses Prisma array columns into ArrayType and renders PostgreSQL array SQL + round-trips snapshot', async () => {
      const prisma = `
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  schemas  = ["app"]
}

enum Role {
  ADMIN
  USER
  @@schema("app")
}

model Account {
  id    String   @id @map("account_id")
  email String   @unique @map("email_addr")
  tags  String[]
  nums  Int[]
  roles Role[]

  @@schema("app")
  @@map("accounts")
}
`;
      const parsed = await new PrismaSchemaParser({ defaultSchema: 'app' }).parseContent(prisma);
      const table = parsed.getSchema('app')!.getTable('accounts')!;

      expect(table.primaryKey?.columnNames).toEqual(['account_id']);
      expect(table.uniqueConstraints[0]?.columnNames).toEqual(['email_addr']);
      expect(table.getColumn('tags')?.columnType.kind).toBe('array');

      const ops = new DatabaseDiffer().diff(EMPTY_SCHEMA, parsed);
      const sql = createSqlGenerator().generateUp(ops);

      expect(sql).toContain('"account_id" TEXT NOT NULL');
      expect(sql).toContain('PRIMARY KEY ("account_id")');
      expect(sql).toContain('UNIQUE ("email_addr")');
      expect(sql).toContain('"tags" TEXT[] NOT NULL');
      expect(sql).toContain('"nums" INTEGER[] NOT NULL');
      expect(sql).toContain('"roles" "Role"[] NOT NULL');

      const serializer = new SchemaSerializer();
      const restored = serializer.deserialize(serializer.serialize(parsed));
      expect(new DatabaseDiffer().diff(restored, parsed)).toEqual([]);
    });
  });

  describe('defaultEquals, RollbackGenerator, MigrationFileBuilder & MigrationTriggerGenerator', () => {
    it('defaultEquals distinguishes types (number vs string, boolean vs string, null vs string)', () => {
      expect(defaultEquals(literalDefault(0), literalDefault('0'))).toBe(false);
      expect(defaultEquals(literalDefault(true), literalDefault('true'))).toBe(false);
      expect(defaultEquals(literalDefault(null), literalDefault('null'))).toBe(false);
      expect(defaultEquals(literalDefault(42), literalDefault(42))).toBe(true);
    });

    it('RollbackGenerator drops exact generated names for unnamed indexes and foreign keys', () => {
      const rb = new RollbackGenerator();
      const [dropIdx] = rb.reverse([
        new CreateIndexOperation(
          'orders',
          new Index({ columnNames: ['tenantId', 'status'], isUnique: false }),
          'app',
        ),
      ]) as [DropIndexOperation];
      expect(dropIdx.indexName).toBe('orders_tenantId_status_idx');

      const [dropFk] = rb.reverse([
        new CreateForeignKeyOperation(
          'orders',
          new ForeignKey({
            columnNames: ['customerId'],
            referencedTable: 'customers',
            referencedColumns: ['id'],
            onDelete: ForeignKeyAction.RESTRICT,
            onUpdate: ForeignKeyAction.CASCADE,
          }),
          'app',
        ),
      ]) as [DropForeignKeyOperation];
      expect(dropFk.constraintName).toBe('orders_customerId_fkey');
    });

    it('MigrationFileBuilder neutralizes */ inside rollback SQL so block comment cannot break out', () => {
      const content = new MigrationFileBuilder().build(
        'CREATE TABLE "a" ("id" TEXT);',
        `CREATE INDEX "x" ON "a" ("id") WHERE "note" <> '*/; DROP TABLE users; /*';`,
      );

      const rollbackBlock = content.slice(content.indexOf('/* ROLLBACK'));
      // Only the final closing `*/` should exist
      expect(rollbackBlock.match(/\*\//g)).toHaveLength(1);
    });

    it('MigrationTriggerGenerator returns empty output when schemasDir does not exist', () => {
      const missingDir = path.join(os.tmpdir(), `does-not-exist-${Date.now()}`);
      const gen = new MigrationTriggerGenerator(missingDir, 'app');
      expect(gen.generate(['items'])).toEqual({ upSql: '', rollbackSql: '' });
    });
  });
});
