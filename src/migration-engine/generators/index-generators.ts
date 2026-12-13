import { CreateIndexOperation, DropIndexOperation } from '../domain/operations';
import { SqlGenerator } from './sql-generator.interface';

function qualify(table: string, schema?: string): string {
  if (schema && schema !== 'public') return `"${schema}"."${table}"`;
  return `"${table}"`;
}

export class CreateIndexSqlGenerator implements SqlGenerator<CreateIndexOperation> {
  generate(op: CreateIndexOperation): string {
    const table = qualify(op.tableName, op.schemaName);
    const columns = op.index.columnNames.map((c) => `"${c}"`).join(', ');
    const unique = op.index.isUnique ? 'UNIQUE ' : '';
    const name = op.index.indexName
      ? `"${op.index.indexName}"`
      : `"${op.tableName}_${op.index.columnNames.join('_')}_idx"`;
    const where = op.index.where
      ? `
    WHERE ${op.index.where}`
      : '';

    return `CREATE
    ${unique}INDEX IF NOT EXISTS
    ${name}
    ON
    ${table}
    (
    ${columns}
    )${where};`;
  }
}

export class DropIndexSqlGenerator implements SqlGenerator<DropIndexOperation> {
  generate(op: DropIndexOperation): string {
    // An index lives in its table's schema; unqualified, it is looked up on the search_path only.
    return `DROP INDEX IF EXISTS ${qualify(op.indexName, op.schemaName)};`;
  }
}
