import {
  ForeignKey,
  Index,
  indexEquals,
  PrimaryKey,
  Table,
  UniqueConstraint,
} from '../domain/models';
import { MigrationOperation } from '../domain/operations';
import {
  CreateForeignKeyOperation,
  CreatePrimaryKeyOperation,
  CreateUniqueConstraintOperation,
  DropForeignKeyOperation,
  DropPrimaryKeyOperation,
  DropUniqueConstraintOperation,
} from '../domain/operations/constraint-operations';
import {
  CreateIndexOperation,
  DropIndexOperation,
} from '../domain/operations/index-operations';

export class ConstraintDiffer {
  diffPrimaryKeys(
    oldTable: Table | undefined,
    newTable: Table,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    if (!oldTable?.primaryKey && newTable.primaryKey) {
      ops.push(
        new CreatePrimaryKeyOperation(
          newTable.name,
          newTable.primaryKey,
          schemaName,
        ),
      );
      return ops;
    }

    if (oldTable?.primaryKey && !newTable.primaryKey) {
      ops.push(
        new DropPrimaryKeyOperation(
          oldTable.name,
          oldTable.primaryKey.constraintName,
          schemaName,
        ),
      );
      return ops;
    }

    if (oldTable?.primaryKey && newTable.primaryKey) {
      if (!this.pkEquals(oldTable.primaryKey, newTable.primaryKey)) {
        ops.push(
          new DropPrimaryKeyOperation(
            oldTable.name,
            oldTable.primaryKey.constraintName,
            schemaName,
          ),
        );
        ops.push(
          new CreatePrimaryKeyOperation(
            newTable.name,
            newTable.primaryKey,
            schemaName,
          ),
        );
      }
    }

    return ops;
  }

  diffForeignKeys(
    oldTable: Table | undefined,
    newTable: Table,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    const oldFks = oldTable?.foreignKeys ?? [];
    const newFks = newTable.foreignKeys;

    const oldFkMap = new Map(
      oldFks.map((fk) => [fk.constraintName ?? this.fkKey(fk), fk]),
    );
    const newFkMap = new Map(
      newFks.map((fk) => [fk.constraintName ?? this.fkKey(fk), fk]),
    );

    for (const [key, newFk] of newFkMap) {
      if (!oldFkMap.has(key)) {
        ops.push(
          new CreateForeignKeyOperation(newTable.name, newFk, schemaName),
        );
      }
    }

    for (const [key, oldFk] of oldFkMap) {
      if (!newFkMap.has(key)) {
        ops.push(
          new DropForeignKeyOperation(
            newTable.name,
            oldFk.constraintName ?? this.fkKey(oldFk),
            schemaName,
          ),
        );
      }
    }

    return ops;
  }

  diffUniqueConstraints(
    oldTable: Table | undefined,
    newTable: Table,
    schemaName?: string,
  ): MigrationOperation[] {
    return this.diffConstraintList(
      oldTable?.uniqueConstraints ?? [],
      newTable.uniqueConstraints,
      newTable.name,
      schemaName,
    );
  }

  diffIndexes(
    oldTable: Table | undefined,
    newTable: Table,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    const oldIdxs = oldTable?.indexes ?? [];
    const newIdxs = newTable.indexes;

    const oldIdxMap = new Map(
      oldIdxs.map((idx) => [idx.indexName ?? this.idxKey(idx), idx]),
    );
    const newIdxMap = new Map(
      newIdxs.map((idx) => [idx.indexName ?? this.idxKey(idx), idx]),
    );

    for (const [key, newIdx] of newIdxMap) {
      const oldIdx = oldIdxMap.get(key);
      if (!oldIdx) {
        ops.push(new CreateIndexOperation(newTable.name, newIdx, schemaName));
      } else if (!indexEquals(oldIdx, newIdx)) {
        // Same name, new columns or predicate: Postgres cannot alter an index, so drop and create.
        ops.push(
          new DropIndexOperation(
            oldIdx.indexName ?? this.idxKey(oldIdx),
            newTable.name,
            schemaName,
            oldIdx,
          ),
        );
        ops.push(new CreateIndexOperation(newTable.name, newIdx, schemaName));
      }
    }

    for (const [key, oldIdx] of oldIdxMap) {
      if (!newIdxMap.has(key)) {
        ops.push(
          new DropIndexOperation(
            oldIdx.indexName ?? this.idxKey(oldIdx),
            newTable.name,
            schemaName,
            oldIdx,
          ),
        );
      }
    }

    return ops;
  }

  private diffConstraintList(
    oldConstraints: readonly UniqueConstraint[],
    newConstraints: readonly UniqueConstraint[],
    tableName: string,
    schemaName?: string,
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];

    const oldMap = new Map(
      oldConstraints.map((c) => [c.constraintName ?? this.uqKey(c), c]),
    );
    const newMap = new Map(
      newConstraints.map((c) => [c.constraintName ?? this.uqKey(c), c]),
    );

    for (const [key, newC] of newMap) {
      if (!oldMap.has(key)) {
        ops.push(
          new CreateUniqueConstraintOperation(tableName, newC, schemaName),
        );
      }
    }

    for (const [key, oldC] of oldMap) {
      if (!newMap.has(key)) {
        ops.push(
          new DropUniqueConstraintOperation(
            tableName,
            oldC.constraintName ?? this.uqKey(oldC),
            schemaName,
          ),
        );
      }
    }

    return ops;
  }

  private pkEquals(a: PrimaryKey, b: PrimaryKey): boolean {
    if (a.columnNames.length !== b.columnNames.length) return false;
    return a.columnNames.every((c, i) => c === b.columnNames[i]);
  }

  private fkKey(fk: ForeignKey): string {
    return `${fk.columnNames.join('_')}_${fk.referencedTable}_${fk.referencedColumns.join('_')}`;
  }

  private idxKey(idx: Index): string {
    return `${idx.columnNames.join('_')}_idx`;
  }

  private uqKey(uq: UniqueConstraint): string {
    return `${uq.columnNames.join('_')}_key`;
  }
}
