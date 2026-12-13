export enum ScalarTypeName {
  TEXT = 'TEXT',
  VARCHAR = 'VARCHAR',
  INTEGER = 'INTEGER',
  BIGINT = 'BIGINT',
  BOOLEAN = 'BOOLEAN',
  FLOAT = 'FLOAT',
  DOUBLE_PRECISION = 'DOUBLE_PRECISION',
  DECIMAL = 'DECIMAL',
  TIMESTAMPTZ = 'TIMESTAMPTZ',
  DATE = 'DATE',
  JSONB = 'JSONB',
  UUID = 'UUID',
  SERIAL = 'SERIAL',
  BIGSERIAL = 'BIGSERIAL',
}

export interface ScalarType {
  kind: 'scalar';
  name: ScalarTypeName;
  length?: number;
  precision?: number;
  scale?: number;
}

export interface EnumType {
  kind: 'enum';
  enumName: string;
}

export interface ArrayType {
  kind: 'array';
  elementType: ColumnType;
}

export type ColumnType = ScalarType | EnumType | ArrayType;

export function scalar(
  name: ScalarTypeName,
  opts?: { length?: number; precision?: number; scale?: number },
): ScalarType {
  return { kind: 'scalar', name, ...opts };
}

export function enumType(enumName: string): EnumType {
  return { kind: 'enum', enumName };
}

export function arrayType(elementType: ColumnType): ArrayType {
  return { kind: 'array', elementType };
}

export function columnTypeEquals(a: ColumnType, b: ColumnType): boolean {
  if (a.kind !== b.kind) return false;

  switch (a.kind) {
    case 'scalar': {
      const sb = b as ScalarType;
      return (
        a.name === sb.name &&
        a.length === sb.length &&
        a.precision === sb.precision &&
        a.scale === sb.scale
      );
    }
    case 'enum': {
      return a.enumName === (b as EnumType).enumName;
    }
    case 'array': {
      return columnTypeEquals(a.elementType, (b as ArrayType).elementType);
    }
  }
}
