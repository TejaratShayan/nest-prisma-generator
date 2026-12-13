import { ForeignKey, PrimaryKey, UniqueConstraint } from '../models';
import { MigrationOperation } from './migration-operation';

export class CreatePrimaryKeyOperation implements MigrationOperation {
  readonly kind = 'create_primary_key';

  constructor(
    readonly tableName: string,
    readonly primaryKey: PrimaryKey,
    readonly schemaName?: string,
  ) {}
}

export class DropPrimaryKeyOperation implements MigrationOperation {
  readonly kind = 'drop_primary_key';

  constructor(
    readonly tableName: string,
    readonly constraintName?: string,
    readonly schemaName?: string,
  ) {}
}

export class CreateForeignKeyOperation implements MigrationOperation {
  readonly kind = 'create_foreign_key';

  constructor(
    readonly tableName: string,
    readonly foreignKey: ForeignKey,
    readonly schemaName?: string,
  ) {}
}

export class DropForeignKeyOperation implements MigrationOperation {
  readonly kind = 'drop_foreign_key';

  constructor(
    readonly tableName: string,
    readonly constraintName: string,
    readonly schemaName?: string,
  ) {}
}

export class CreateUniqueConstraintOperation implements MigrationOperation {
  readonly kind = 'create_unique_constraint';

  constructor(
    readonly tableName: string,
    readonly constraint: UniqueConstraint,
    readonly schemaName?: string,
  ) {}
}

export class DropUniqueConstraintOperation implements MigrationOperation {
  readonly kind = 'drop_unique_constraint';

  constructor(
    readonly tableName: string,
    readonly constraintName: string,
    readonly schemaName?: string,
  ) {}
}
