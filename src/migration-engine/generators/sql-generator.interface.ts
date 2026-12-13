import { MigrationOperation } from '../domain/operations';

export interface SqlGenerator<T extends MigrationOperation> {
  generate(op: T): string;
}
