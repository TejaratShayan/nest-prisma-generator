import { DatabaseSchema } from '../domain/models';
import { MigrationOperation } from '../domain/operations';

export interface SchemaDiffer {
  diff(
    oldSchema: DatabaseSchema,
    newSchema: DatabaseSchema,
  ): MigrationOperation[];
}
