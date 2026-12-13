import { Column, Table } from '../domain/models';
import { columnTypeEquals } from '../domain/models/column-type';
import { defaultEquals } from '../domain/models/default-value';
import { MigrationOperation } from '../domain/operations';
import {
  AddColumnOperation,
  AlterColumnDefaultOperation,
  AlterColumnNullabilityOperation,
  AlterColumnTypeOperation,
  DropColumnOperation,
} from '../domain/operations/column-operations';

export class TableDiffer {
  diffColumns(
    oldTable: Table | undefined,
    newTable: Table,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];
    const tableName = newTable.name;
    const oldColumns = oldTable ? [...oldTable.columns.entries()] : [];

    if (!oldTable) {
      for (const col of newTable.columnList) {
        ops.push(new AddColumnOperation(tableName, col, schemaName));
      }
      return ops;
    }

    const oldColMap = new Map(oldColumns);
    const newCols = [...newTable.columns.entries()];

    for (const [colName, newCol] of newCols) {
      const oldCol = oldColMap.get(colName);

      if (!oldCol) {
        ops.push(new AddColumnOperation(tableName, newCol, schemaName));
        continue;
      }

      const changes = this.diffSingleColumn(
        oldCol,
        newCol,
        tableName,
        schemaName,
      );
      ops.push(...changes);
    }

    for (const [colName, _oldCol] of oldColMap) {
      if (!newTable.hasColumn(colName)) {
        ops.push(new DropColumnOperation(tableName, colName, schemaName));
      }
    }

    return ops;
  }

  private diffSingleColumn(
    oldCol: Column,
    newCol: Column,
    tableName: string,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    if (!columnTypeEquals(oldCol.columnType, newCol.columnType)) {
      ops.push(
        new AlterColumnTypeOperation(
          tableName,
          newCol.name,
          newCol.columnType,
          oldCol.columnType,
          schemaName,
        ),
      );
    }

    if (oldCol.isNullable !== newCol.isNullable) {
      ops.push(
        new AlterColumnNullabilityOperation(
          tableName,
          newCol.name,
          !newCol.isNullable,
          schemaName,
        ),
      );
    }

    if (!defaultEquals(oldCol.defaultValue, newCol.defaultValue)) {
      ops.push(
        new AlterColumnDefaultOperation(
          tableName,
          newCol.name,
          newCol.defaultValue,
          oldCol.defaultValue,
          schemaName,
        ),
      );
    }

    return ops;
  }
}
