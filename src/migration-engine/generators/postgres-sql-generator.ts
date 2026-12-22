import { MigrationOperation } from '../domain/operations';
import { SqlGenerator } from './sql-generator.interface';

const UP_ORDER: string[] = [
  'create_enum',
  'alter_enum_add_value',
  'create_table',
  'drop_constraint',
  'drop_foreign_key',
  'drop_unique_constraint',
  'drop_primary_key',
  'drop_index',
  'create_primary_key',
  'add_column',
  'alter_column_type',
  'alter_column_nullability',
  'alter_column_default',
  'create_index',
  'create_unique_constraint',
  'create_foreign_key',
  'drop_column',
  'drop_table',
  'drop_enum',
];

const ROLLBACK_ORDER: string[] = [
  'drop_foreign_key',
  'drop_unique_constraint',
  'drop_primary_key',
  'drop_index',
  'create_index',
  'alter_column_default',
  'alter_column_nullability',
  'alter_column_type',
  'drop_column',
  'drop_table',
  'drop_enum',
  'drop_constraint',
];

export class PostgresSqlGenerator {
  private generators = new Map<string, SqlGenerator<any>>();

  register(kind: string, generator: SqlGenerator<any>): void {
    this.generators.set(kind, generator);
  }

  generateUp(operations: MigrationOperation[]): string {
    const ordered = this.sortByOrder(operations, UP_ORDER);
    return this.generateSql(ordered);
  }

  generateDown(operations: MigrationOperation[]): string {
    const ordered = this.sortByOrder(operations, ROLLBACK_ORDER);
    return this.generateSql(ordered);
  }

  private generateSql(operations: MigrationOperation[]): string {
    const statements: string[] = [];

    for (const op of operations) {
      const generator = this.generators.get(op.kind);
      if (!generator) {
        statements.push(`-- Unhandled operation: ${op.kind}`);
        continue;
      }

      const sql = generator.generate(op);
      if (sql) {
        statements.push(sql);
      }
    }

    return statements.join('\n\n');
  }

  private sortByOrder(
    ops: MigrationOperation[],
    order: string[],
  ): MigrationOperation[] {
    const orderMap = new Map(order.map((k, i) => [k, i]));

    return [...ops].sort((a, b) => {
      const aOrder = orderMap.get(a.kind) ?? 999;
      const bOrder = orderMap.get(b.kind) ?? 999;
      return aOrder - bOrder;
    });
  }
}
