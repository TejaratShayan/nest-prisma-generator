import { ColumnType, scalar, ScalarTypeName } from '../domain/models';

export class TypeMapper {
  prismaTypeToScalar(prismaType: string): ColumnType {
    switch (prismaType) {
      case 'String':
        return scalar(ScalarTypeName.TEXT);
      case 'Int':
        return scalar(ScalarTypeName.INTEGER);
      case 'Boolean':
        return scalar(ScalarTypeName.BOOLEAN);
      case 'Float':
        return scalar(ScalarTypeName.DOUBLE_PRECISION);
      case 'DateTime':
        return scalar(ScalarTypeName.TIMESTAMPTZ);
      case 'BigInt':
        return scalar(ScalarTypeName.BIGINT);
      case 'Decimal':
        return scalar(ScalarTypeName.DECIMAL);
      case 'Json':
        return scalar(ScalarTypeName.JSONB);
      default:
        return scalar(ScalarTypeName.TEXT);
    }
  }

  /**
   * Maps a field's native type (`@db.*`) to the column type the migration renders.
   *
   * Prisma's DMMF sends the arguments as one array of strings — `['Decimal', ['7', '4']]` for
   * `@db.Decimal(7, 4)` — so they are read from that array and turned into numbers. Arguments
   * spread flat (`['Decimal', 7, 4]`) are read the same way.
   *
   * @param nativeType - The DMMF `nativeType` of the field: its name, then its arguments.
   * @returns The column type; an unknown native type maps to TEXT.
   *
   * @example
   * new TypeMapper().nativeTypeToColumnType(['Decimal', ['7', '4']]);
   * // { kind: 'scalar', name: 'DECIMAL', precision: 7, scale: 4 }
   */
  nativeTypeToColumnType(nativeType: [string, ...unknown[]]): ColumnType {
    const [name, ...rest] = nativeType;
    const args = (Array.isArray(rest[0]) ? rest[0] : rest).map((arg) =>
      Number(arg),
    );

    switch (name) {
      case 'VarChar':
        return scalar(ScalarTypeName.VARCHAR, { length: args[0] ?? 255 });
      case 'Decimal':
        return scalar(ScalarTypeName.DECIMAL, {
          precision: args[0] ?? 10,
          scale: args[1] ?? 0,
        });
      case 'TimestampTz':
        return scalar(ScalarTypeName.TIMESTAMPTZ);
      case 'Date':
        return scalar(ScalarTypeName.DATE);
      case 'Text':
        return scalar(ScalarTypeName.TEXT);
      case 'Uuid':
        return scalar(ScalarTypeName.UUID);
      case 'Int':
        return scalar(ScalarTypeName.INTEGER);
      case 'BigInt':
        return scalar(ScalarTypeName.BIGINT);
      case 'Float':
        return scalar(ScalarTypeName.DOUBLE_PRECISION);
      case 'Double':
        return scalar(ScalarTypeName.DOUBLE_PRECISION);
      case 'Json':
      case 'JsonB':
        return scalar(ScalarTypeName.JSONB);
      case 'Boolean':
        return scalar(ScalarTypeName.BOOLEAN);
      default:
        return scalar(ScalarTypeName.TEXT);
    }
  }
}
