import { arrayType, Column, ColumnType, enumType } from '../domain/models';
import { AttributeMapper } from './attribute-mapper';
import { TypeMapper } from './type-mapper';

export class FieldMapper {
  constructor(
    private readonly typeMapper: TypeMapper = new TypeMapper(),
    private readonly attributeMapper: AttributeMapper = new AttributeMapper(),
  ) {}

  mapScalarField(field: any, enums: Set<string>): Column {
    const baseType = this.mapColumnType(field, enums);
    const columnType = field.isList ? arrayType(baseType) : baseType;

    return new Column({
      name: field.dbName ?? field.databaseName ?? field.name,
      columnType,
      isNullable: !field.isRequired,
      defaultValue: this.attributeMapper.extractDefault(field),
      isIdentity: this.attributeMapper.isIdentity(field),
      isArray: field.isList,
    });
  }

  private mapColumnType(field: any, _enums: Set<string>): ColumnType {
    if (field.kind === 'enum') {
      return enumType(field.type);
    }

    if (field.kind === 'unsupported') {
      return this.typeMapper.prismaTypeToScalar('String');
    }

    if (field.nativeType && field.nativeType.length > 0) {
      return this.typeMapper.nativeTypeToColumnType(field.nativeType);
    }

    return this.typeMapper.prismaTypeToScalar(field.type);
  }
}
