export enum ForeignKeyAction {
  CASCADE = 'CASCADE',
  RESTRICT = 'RESTRICT',
  NO_ACTION = 'NO ACTION',
  SET_NULL = 'SET NULL',
  SET_DEFAULT = 'SET DEFAULT',
}

export interface ForeignKeyProperties {
  columnNames: string[];
  referencedTable: string;
  referencedColumns: string[];
  onDelete: ForeignKeyAction;
  onUpdate: ForeignKeyAction;
  constraintName?: string;
}

export class ForeignKey {
  readonly columnNames: readonly string[];
  readonly referencedTable: string;
  readonly referencedColumns: readonly string[];
  readonly onDelete: ForeignKeyAction;
  readonly onUpdate: ForeignKeyAction;
  readonly constraintName?: string;
  /**
   * Schema of the referenced table. The parser never sets it, so a reference stays unqualified
   * and resolves on the search_path, as it always has; declared so the FK generator type-checks.
   */
  readonly schemaName?: string;

  constructor(props: ForeignKeyProperties) {
    this.columnNames = Object.freeze([...props.columnNames]);
    this.referencedTable = props.referencedTable;
    this.referencedColumns = Object.freeze([...props.referencedColumns]);
    this.onDelete = props.onDelete;
    this.onUpdate = props.onUpdate;
    this.constraintName = props.constraintName;
  }
}
