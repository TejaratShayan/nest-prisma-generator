import { DatabaseSchema } from '../domain/models';
import {
  CreateEnumOperation,
  CreateTableOperation,
  DropTableOperation,
  MigrationOperation,
} from '../domain/operations';
import { ConstraintDiffer } from './constraint-differ';
import { EnumDiffer } from './enum-differ';
import { SchemaDiffer } from './schema-differ';
import { TableDiffer } from './table-differ';

export class DatabaseDiffer implements SchemaDiffer {
  private readonly enumDiffer: EnumDiffer;
  private readonly tableDiffer: TableDiffer;
  private readonly constraintDiffer: ConstraintDiffer;

  constructor(
    enumDiffer?: EnumDiffer,
    tableDiffer?: TableDiffer,
    constraintDiffer?: ConstraintDiffer,
  ) {
    this.enumDiffer = enumDiffer ?? new EnumDiffer();
    this.tableDiffer = tableDiffer ?? new TableDiffer();
    this.constraintDiffer = constraintDiffer ?? new ConstraintDiffer();
  }

  diff(
    oldSchema: DatabaseSchema,
    newSchema: DatabaseSchema,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    const oldSchemaDef = oldSchema.getDefaultSchema();
    const newSchemaDef = newSchema.getDefaultSchema();

    if (!newSchemaDef) return ops;

    const schemaName =
      newSchemaDef.name !== 'public' ? newSchemaDef.name : undefined;

    if (oldSchemaDef) {
      ops.push(
        ...this.enumDiffer.diff(oldSchemaDef.enumList, newSchemaDef.enumList),
      );
    } else {
      for (const e of newSchemaDef.enumList) {
        ops.push(new CreateEnumOperation(e));
      }
    }

    if (!oldSchemaDef) {
      for (const table of newSchemaDef.tableList) {
        ops.push(new CreateTableOperation(table));
      }
      for (const table of newSchemaDef.tableList) {
        ops.push(
          ...this.constraintDiffer.diffUniqueConstraints(
            undefined,
            table,
            schemaName,
          ),
        );
        ops.push(
          ...this.constraintDiffer.diffIndexes(undefined, table, schemaName),
        );
        ops.push(
          ...this.constraintDiffer.diffForeignKeys(
            undefined,
            table,
            schemaName,
          ),
        );
      }
      return ops;
    }

    const oldTableMap = new Map(oldSchemaDef.tableList.map((t) => [t.name, t]));

    for (const newTable of newSchemaDef.tableList) {
      const oldTable = oldTableMap.get(newTable.name);

      if (!oldTable) {
        ops.push(new CreateTableOperation(newTable));
        ops.push(
          ...this.constraintDiffer.diffUniqueConstraints(
            undefined,
            newTable,
            schemaName,
          ),
        );
        ops.push(
          ...this.constraintDiffer.diffIndexes(undefined, newTable, schemaName),
        );
        ops.push(
          ...this.constraintDiffer.diffForeignKeys(
            undefined,
            newTable,
            schemaName,
          ),
        );
        continue;
      }

      ops.push(...this.tableDiffer.diffColumns(oldTable, newTable, schemaName));
      ops.push(
        ...this.constraintDiffer.diffPrimaryKeys(
          oldTable,
          newTable,
          schemaName,
        ),
      );
      ops.push(
        ...this.constraintDiffer.diffForeignKeys(
          oldTable,
          newTable,
          schemaName,
        ),
      );
      ops.push(
        ...this.constraintDiffer.diffUniqueConstraints(
          oldTable,
          newTable,
          schemaName,
        ),
      );
      ops.push(
        ...this.constraintDiffer.diffIndexes(oldTable, newTable, schemaName),
      );
    }

    for (const oldTable of oldSchemaDef.tableList) {
      if (!newSchemaDef.hasTable(oldTable.name)) {
        ops.push(new DropTableOperation(oldTable.name, oldTable.schemaName));
      }
    }

    return ops;
  }
}
