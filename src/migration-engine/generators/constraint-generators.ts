import { ForeignKeyAction, uniqueConstraintName } from '../domain/models';
import {
  CreateForeignKeyOperation,
  CreatePrimaryKeyOperation,
  CreateUniqueConstraintOperation,
  DropForeignKeyOperation,
  DropPrimaryKeyOperation,
  DropUniqueConstraintOperation,
} from '../domain/operations';
import { SqlGenerator } from './sql-generator.interface';

/** `"schema"."table"`, or just `"table"` for the public schema or none. */
function qualify(table: string, schema?: string): string {
  if (schema && schema !== 'public') return `"${schema}"."${table}"`;
  return `"${table}"`;
}

/**
 * SQL of a `create_primary_key` operation.
 *
 * @example
 * new CreatePrimaryKeySqlGenerator().generate(op);
 * // ALTER TABLE "gateway"."widgets" ADD CONSTRAINT "widgets_pkey" PRIMARY KEY ("id");
 */
export class CreatePrimaryKeySqlGenerator implements SqlGenerator<CreatePrimaryKeyOperation> {
  /** @returns The `ALTER TABLE ... ADD CONSTRAINT ... PRIMARY KEY` statement. */
  generate(op: CreatePrimaryKeyOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const cols = op.primaryKey.columnNames.map((c) => `"${c}"`).join(', ');
    const name = op.primaryKey.constraintName ?? `${op.tableName}_pkey`;

    return `ALTER TABLE ${table}
        ADD CONSTRAINT "${name}" PRIMARY KEY (${cols});`;
  }
}

/**
 * SQL of a `drop_primary_key` operation.
 *
 * @example
 * new DropPrimaryKeySqlGenerator().generate(op);
 * // ALTER TABLE "gateway"."widgets" DROP CONSTRAINT IF EXISTS "widgets_pkey";
 */
export class DropPrimaryKeySqlGenerator implements SqlGenerator<DropPrimaryKeyOperation> {
  /** @returns The `ALTER TABLE ... DROP CONSTRAINT IF EXISTS` statement. */
  generate(op: DropPrimaryKeyOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const name = op.constraintName ?? `${op.tableName}_pkey`;
    return `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "${name}";`;
  }
}

/**
 * SQL of a `create_foreign_key` operation.
 *
 * @example
 * new CreateForeignKeySqlGenerator().generate(op);
 * // ALTER TABLE "gateway"."product_chains" ADD CONSTRAINT "product_chains_productId_fkey"
 * //   FOREIGN KEY ("productId") REFERENCES "gateway"."products" ("id") ON DELETE RESTRICT ...;
 */
export class CreateForeignKeySqlGenerator implements SqlGenerator<CreateForeignKeyOperation> {
  /** @returns The `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` statement. */
  generate(op: CreateForeignKeyOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const fk = op.foreignKey;
    const cols = fk.columnNames.map((c) => `"${c}"`).join(', ');
    const refTable = fk.schemaName
      ? `"${fk.schemaName}"."${fk.referencedTable}"`
      : `"${fk.referencedTable}"`;
    const refCols = fk.referencedColumns.map((c) => `"${c}"`).join(', ');
    const name =
      fk.constraintName ?? `${op.tableName}_${fk.columnNames[0]}_fkey`;

    return (
      `ALTER TABLE ${table}
          ADD CONSTRAINT "${name}" ` +
      `FOREIGN KEY (${cols}) REFERENCES ${refTable} (${refCols})` +
      ` ON DELETE ${this.renderAction(fk.onDelete)}` +
      ` ON UPDATE ${this.renderAction(fk.onUpdate)};`
    );
  }

  /** `SET_NULL` → `SET NULL`, and so on. */
  private renderAction(action: ForeignKeyAction): string {
    return action.replace('_', ' ');
  }
}

/**
 * SQL of a `drop_foreign_key` operation.
 *
 * @example
 * new DropForeignKeySqlGenerator().generate(op);
 * // ALTER TABLE "gateway"."product_chains" DROP CONSTRAINT IF EXISTS "product_chains_productId_fkey";
 */
export class DropForeignKeySqlGenerator implements SqlGenerator<DropForeignKeyOperation> {
  /** @returns The `ALTER TABLE ... DROP CONSTRAINT IF EXISTS` statement. */
  generate(op: DropForeignKeyOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    return `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "${op.constraintName}";`;
  }
}

/**
 * SQL of a `create_unique_constraint` operation. The name comes from {@link uniqueConstraintName},
 * the same function the rollback uses to drop it.
 *
 * @example
 * new CreateUniqueConstraintSqlGenerator().generate(op);
 * // ALTER TABLE "gateway"."product_chains"
 * //   ADD CONSTRAINT "product_chains_productId_slug_key" UNIQUE ("productId", "slug");
 */
export class CreateUniqueConstraintSqlGenerator implements SqlGenerator<CreateUniqueConstraintOperation> {
  /** @returns The `ALTER TABLE ... ADD CONSTRAINT ... UNIQUE` statement. */
  generate(op: CreateUniqueConstraintOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const cols = op.constraint.columnNames.map((c) => `"${c}"`).join(', ');
    const name = uniqueConstraintName(op.tableName, op.constraint);

    return `ALTER TABLE ${table}
        ADD CONSTRAINT "${name}" UNIQUE (${cols});`;
  }
}

/**
 * SQL of a `drop_unique_constraint` operation. A name that does not contain the table name (the
 * differ's `<col>_<col>_key` for an unnamed constraint) is prefixed with it, which gives the name
 * {@link uniqueConstraintName} built when the constraint was created.
 *
 * @example
 * new DropUniqueConstraintSqlGenerator().generate(
 *   new DropUniqueConstraintOperation('product_chains', 'product_chains_productId_slug_key', 'gateway'),
 * );
 * // ALTER TABLE "gateway"."product_chains" DROP CONSTRAINT IF EXISTS "product_chains_productId_slug_key";
 */
export class DropUniqueConstraintSqlGenerator implements SqlGenerator<DropUniqueConstraintOperation> {
  /** @returns The `ALTER TABLE ... DROP CONSTRAINT IF EXISTS` statement. */
  generate(op: DropUniqueConstraintOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const name = op.constraintName.includes(op.tableName)
      ? op.constraintName
      : `${op.tableName}_${op.constraintName}`;
    return `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "${name}";`;
  }
}
