import { Column, ColumnType, DefaultValue } from '../models';
import { MigrationOperation } from './migration-operation';

export class AddColumnOperation implements MigrationOperation {
  readonly kind = 'add_column';

  constructor(
    readonly tableName: string,
    readonly column: Column,
    readonly schemaName?: string,
  ) {}
}

export class DropColumnOperation implements MigrationOperation {
  readonly kind = 'drop_column';

  constructor(
    readonly tableName: string,
    readonly columnName: string,
    readonly schemaName?: string,
  ) {}
}

export class RenameColumnOperation implements MigrationOperation {
  readonly kind = 'rename_column';

  constructor(
    readonly tableName: string,
    readonly oldName: string,
    readonly newName: string,
    readonly schemaName?: string,
  ) {}
}

export class AlterColumnTypeOperation implements MigrationOperation {
  readonly kind = 'alter_column_type';

  constructor(
    readonly tableName: string,
    readonly columnName: string,
    readonly newType: ColumnType,
    readonly oldType: ColumnType,
    readonly schemaName?: string,
  ) {}
}

export class AlterColumnNullabilityOperation implements MigrationOperation {
  readonly kind = 'alter_column_nullability';

  constructor(
    readonly tableName: string,
    readonly columnName: string,
    readonly setNotNull: boolean,
    readonly schemaName?: string,
  ) {}
}

export class AlterColumnDefaultOperation implements MigrationOperation {
  readonly kind = 'alter_column_default';

  constructor(
    readonly tableName: string,
    readonly columnName: string,
    readonly newDefault: DefaultValue | undefined,
    readonly oldDefault: DefaultValue | undefined,
    readonly schemaName?: string,
  ) {}

  get isDropDefault(): boolean {
    return !this.newDefault && !!this.oldDefault;
  }

  get isSetDefault(): boolean {
    return !!this.newDefault && !this.oldDefault;
  }

  get isChangeDefault(): boolean {
    return !!this.newDefault && !!this.oldDefault;
  }
}
