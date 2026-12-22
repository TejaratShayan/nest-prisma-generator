import {
  AlterEnumAddValueOperation,
  CreateEnumOperation,
  DropEnumOperation,
} from '../domain/operations';
import { SqlGenerator } from './sql-generator.interface';

export class CreateEnumSqlGenerator implements SqlGenerator<CreateEnumOperation> {
  generate(op: CreateEnumOperation): string {
    const values = op.enumDef.values
      .map((v) => `'${v.name.replaceAll("'", "''")}'`)
      .join(', ');
    return `CREATE TYPE "${op.enumDef.name}" AS ENUM (${values});`;
  }
}

export class DropEnumSqlGenerator implements SqlGenerator<DropEnumOperation> {
  generate(op: DropEnumOperation): string {
    return `DROP TYPE IF EXISTS "${op.enumName}";`;
  }
}

export class AlterEnumAddValueSqlGenerator implements SqlGenerator<AlterEnumAddValueOperation> {
  generate(op: AlterEnumAddValueOperation): string {
    return `ALTER TYPE "${op.enumName}" ADD VALUE '${op.value.replaceAll("'", "''")}';`;
  }
}
