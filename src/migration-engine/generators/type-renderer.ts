import { ColumnType, ScalarType, ScalarTypeName } from '../domain/models';

export class TypeRenderer {
  render(columnType: ColumnType): string {
    switch (columnType.kind) {
      case 'scalar':
        return this.renderScalar(columnType);
      case 'enum':
        return `"${columnType.enumName}"`;
      case 'array':
        return `${this.render(columnType.elementType)}[]`;
    }
  }

  private renderScalar(type: ScalarType): string {
    switch (type.name) {
      case ScalarTypeName.TEXT:
        return 'TEXT';
      case ScalarTypeName.VARCHAR:
        return `VARCHAR(${type.length ?? 255})`;
      case ScalarTypeName.INTEGER:
        return 'INTEGER';
      case ScalarTypeName.BIGINT:
        return 'BIGINT';
      case ScalarTypeName.BOOLEAN:
        return 'BOOLEAN';
      case ScalarTypeName.DOUBLE_PRECISION:
        return 'DOUBLE PRECISION';
      case ScalarTypeName.DECIMAL:
        return `DECIMAL(${type.precision ?? 10}, ${type.scale ?? 0})`;
      case ScalarTypeName.TIMESTAMPTZ:
        return 'TIMESTAMPTZ';
      case ScalarTypeName.DATE:
        return 'DATE';
      case ScalarTypeName.JSONB:
        return 'JSONB';
      case ScalarTypeName.UUID:
        return 'UUID';
      case ScalarTypeName.SERIAL:
        return 'SERIAL';
      case ScalarTypeName.BIGSERIAL:
        return 'BIGSERIAL';
      case ScalarTypeName.FLOAT:
        return 'REAL';
      default:
        return 'TEXT';
    }
  }
}
