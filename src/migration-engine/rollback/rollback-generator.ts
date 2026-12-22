import { uniqueConstraintName } from '../domain/models';
import { MigrationOperation } from '../domain/operations';
import {
  AddColumnOperation,
  AlterColumnDefaultOperation,
  AlterColumnNullabilityOperation,
  AlterColumnTypeOperation,
  DropColumnOperation,
} from '../domain/operations/column-operations';
import {
  CreateForeignKeyOperation,
  CreatePrimaryKeyOperation,
  CreateUniqueConstraintOperation,
  DropForeignKeyOperation,
  DropPrimaryKeyOperation,
  DropUniqueConstraintOperation,
} from '../domain/operations/constraint-operations';
import {
  CreateEnumOperation,
  DropEnumOperation,
} from '../domain/operations/enum-operations';
import {
  CreateIndexOperation,
  DropIndexOperation,
} from '../domain/operations/index-operations';
import {
  CreateTableOperation,
  DropTableOperation,
} from '../domain/operations/table-operations';

/**
 * Writes the ROLLBACK section of a migration: the inverse of every operation of the UP section, in
 * reverse order. A drop has no inverse (it carries only a name, never the definition or the data it
 * destroyed), so it is left out rather than faked.
 *
 * An inverse must name exactly what the UP statement created: a create of a unique constraint is
 * undone by dropping {@link uniqueConstraintName}'s name, the one the UP statement used.
 *
 * @example
 * const down = new RollbackGenerator().reverse([
 *   new CreateUniqueConstraintOperation('product_chains', new UniqueConstraint({ columnNames: ['productId', 'slug'] }), 'gateway'),
 * ]);
 * // [DropUniqueConstraintOperation('product_chains', 'product_chains_productId_slug_key', 'gateway')]
 */
export class RollbackGenerator {
  /**
   * @param operations - The UP operations, in the order they run.
   * @returns Their inverses, last operation first; operations without an inverse are left out.
   */
  reverse(operations: MigrationOperation[]): MigrationOperation[] {
    const reversed: MigrationOperation[] = [];

    for (let i = operations.length - 1; i >= 0; i--) {
      const op = operations[i];
      const inverse = this.invert(op);
      if (inverse) {
        reversed.push(inverse);
      }
    }

    return reversed;
  }

  /** The inverse of one operation, or null when it has none (a drop, an added enum value). */
  private invert(op: MigrationOperation): MigrationOperation | null {
    switch (op.kind) {
      case 'create_table':
        return new DropTableOperation(
          (op as CreateTableOperation).table.name,
          (op as CreateTableOperation).table.schemaName,
        );

      case 'drop_table':
        return null;

      case 'add_column':
        return new DropColumnOperation(
          (op as AddColumnOperation).tableName,
          (op as AddColumnOperation).column.name,
          (op as AddColumnOperation).schemaName,
        );

      case 'drop_column':
        return null;

      case 'alter_column_type':
        return new AlterColumnTypeOperation(
          (op as AlterColumnTypeOperation).tableName,
          (op as AlterColumnTypeOperation).columnName,
          (op as AlterColumnTypeOperation).oldType,
          (op as AlterColumnTypeOperation).newType,
          (op as AlterColumnTypeOperation).schemaName,
        );

      case 'alter_column_nullability':
        return new AlterColumnNullabilityOperation(
          (op as AlterColumnNullabilityOperation).tableName,
          (op as AlterColumnNullabilityOperation).columnName,
          !(op as AlterColumnNullabilityOperation).setNotNull,
          (op as AlterColumnNullabilityOperation).schemaName,
        );

      case 'alter_column_default':
        return new AlterColumnDefaultOperation(
          (op as AlterColumnDefaultOperation).tableName,
          (op as AlterColumnDefaultOperation).columnName,
          (op as AlterColumnDefaultOperation).oldDefault,
          (op as AlterColumnDefaultOperation).newDefault,
          (op as AlterColumnDefaultOperation).schemaName,
        );

      case 'create_enum':
        return new DropEnumOperation(
          (op as CreateEnumOperation).enumDef.name,
          (op as CreateEnumOperation).enumDef.schemaName,
        );

      case 'drop_enum':
        return null;

      case 'alter_enum_add_value':
        return null;

      case 'create_index': {
        const createIdx = op as CreateIndexOperation;
        return new DropIndexOperation(
          createIdx.index.indexName ??
            `${createIdx.tableName}_${createIdx.index.columnNames.join('_')}_idx`,
          createIdx.tableName,
          createIdx.schemaName,
        );
      }

      case 'drop_index': {
        const drop = op as DropIndexOperation;
        return drop.index && drop.tableName
          ? new CreateIndexOperation(
              drop.tableName,
              drop.index,
              drop.schemaName,
            )
          : null;
      }

      case 'create_primary_key':
        return new DropPrimaryKeyOperation(
          (op as CreatePrimaryKeyOperation).tableName,
          (op as CreatePrimaryKeyOperation).primaryKey.constraintName,
          (op as CreatePrimaryKeyOperation).schemaName,
        );

      case 'drop_primary_key':
        return null;

      case 'create_foreign_key': {
        const createFk = op as CreateForeignKeyOperation;
        return new DropForeignKeyOperation(
          createFk.tableName,
          createFk.foreignKey.constraintName ??
            `${createFk.tableName}_${createFk.foreignKey.columnNames[0]}_fkey`,
          createFk.schemaName,
        );
      }

      case 'drop_foreign_key':
        return null;

      case 'create_unique_constraint': {
        const create = op as CreateUniqueConstraintOperation;
        // The very name the UP statement gave it (`<table>_<cols>_key` for an unnamed @@unique).
        return new DropUniqueConstraintOperation(
          create.tableName,
          uniqueConstraintName(create.tableName, create.constraint),
          create.schemaName,
        );
      }

      case 'drop_unique_constraint':
        return null;

      case 'drop_constraint':
        return null;

      default:
        return null;
    }
  }
}
