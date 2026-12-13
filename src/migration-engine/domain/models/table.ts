import { Column } from './column';
import { ForeignKey } from './foreign-key';
import { Index } from './index';
import { PrimaryKey } from './primary-key';
import { UniqueConstraint } from './unique-constraint';

export interface TableProperties {
  name: string;
  logicalName: string;
  schemaName?: string;
  columns: Column[];
  primaryKey?: PrimaryKey;
  foreignKeys?: ForeignKey[];
  uniqueConstraints?: UniqueConstraint[];
  indexes?: Index[];
}

export class Table {
  readonly name: string;
  readonly logicalName: string;
  readonly schemaName?: string;
  readonly columns: ReadonlyMap<string, Column>;
  readonly primaryKey?: PrimaryKey;
  readonly foreignKeys: readonly ForeignKey[];
  readonly uniqueConstraints: readonly UniqueConstraint[];
  readonly indexes: readonly Index[];

  constructor(props: TableProperties) {
    this.name = props.name;
    this.logicalName = props.logicalName;
    this.schemaName = props.schemaName;
    this.columns = new Map(props.columns.map((c) => [c.name, c]));
    this.primaryKey = props.primaryKey;
    this.foreignKeys = Object.freeze([...(props.foreignKeys ?? [])]);
    this.uniqueConstraints = Object.freeze([
      ...(props.uniqueConstraints ?? []),
    ]);
    this.indexes = Object.freeze([...(props.indexes ?? [])]);
  }

  get columnList(): readonly Column[] {
    return [...this.columns.values()];
  }

  getColumn(name: string): Column | undefined {
    return this.columns.get(name);
  }

  hasColumn(name: string): boolean {
    return this.columns.has(name);
  }
}
