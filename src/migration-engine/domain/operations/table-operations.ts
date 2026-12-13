import { Table } from '../models';
import { MigrationOperation } from './migration-operation';

export class CreateTableOperation implements MigrationOperation {
  readonly kind = 'create_table';

  constructor(readonly table: Table) {}
}

export class DropTableOperation implements MigrationOperation {
  readonly kind = 'drop_table';

  constructor(
    readonly tableName: string,
    readonly schemaName?: string,
  ) {}
}

export class RenameTableOperation implements MigrationOperation {
  readonly kind = 'rename_table';

  constructor(
    readonly oldName: string,
    readonly newName: string,
    readonly schemaName?: string,
  ) {}
}
