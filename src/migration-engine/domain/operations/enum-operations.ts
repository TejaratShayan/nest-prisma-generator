import { DatabaseEnum } from '../models';
import { MigrationOperation } from './migration-operation';

export class CreateEnumOperation implements MigrationOperation {
  readonly kind = 'create_enum';

  constructor(readonly enumDef: DatabaseEnum) {}
}

export class DropEnumOperation implements MigrationOperation {
  readonly kind = 'drop_enum';

  constructor(
    readonly enumName: string,
    readonly schemaName?: string,
  ) {}
}

export class AlterEnumAddValueOperation implements MigrationOperation {
  readonly kind = 'alter_enum_add_value';

  constructor(
    readonly enumName: string,
    readonly value: string,
    readonly schemaName?: string,
  ) {}
}
