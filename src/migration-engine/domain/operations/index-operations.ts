import { Index } from '../models';
import { MigrationOperation } from './migration-operation';

export class CreateIndexOperation implements MigrationOperation {
  readonly kind = 'create_index';

  constructor(
    readonly tableName: string,
    readonly index: Index,
    readonly schemaName?: string,
  ) {}
}

export class DropIndexOperation implements MigrationOperation {
  readonly kind = 'drop_index';

  constructor(
    readonly indexName: string,
    readonly tableName?: string,
    readonly schemaName?: string,
    /** The dropped definition, so the rollback can create it again. */
    readonly index?: Index,
  ) {}
}
