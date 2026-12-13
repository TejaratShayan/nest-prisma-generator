import {
  arrayType,
  Column,
  ColumnType,
  DatabaseEnum,
  DatabaseSchema,
  DefaultValue,
  enumType,
  EnumValue,
  ForeignKey,
  ForeignKeyAction,
  Index,
  PrimaryKey,
  scalar,
  ScalarTypeName,
  Schema,
  Table,
  UniqueConstraint,
} from '../domain/models';
import {
  autoincrementDefault,
  expressionDefault,
  literalDefault,
} from '../domain/models/default-value';

export class SchemaSerializer {
  serialize(schema: DatabaseSchema): string {
    const data: any = {
      schemas: schema.schemaList.map((s) => ({
        name: s.name,
        tables: s.tableList.map((t) => ({
          name: t.name,
          logicalName: t.logicalName,
          schemaName: t.schemaName,
          columns: t.columnList.map(serializeColumn),
          primaryKey: t.primaryKey
            ? serializePrimaryKey(t.primaryKey)
            : undefined,
          foreignKeys: t.foreignKeys.map(serializeForeignKey),
          uniqueConstraints: t.uniqueConstraints.map(serializeUnique),
          indexes: t.indexes.map(serializeIndex),
        })),
        enums: s.enumList.map(serializeEnum),
      })),
    };

    return JSON.stringify(data, null, 2);
  }

  deserialize(json: string): DatabaseSchema {
    const data = JSON.parse(json);

    const schemas = data.schemas.map((s: any) => {
      const tables = s.tables.map((t: any) => {
        const columns = t.columns.map((c: any) => deserializeColumn(c));

        return new Table({
          name: t.name,
          logicalName: t.logicalName,
          schemaName: t.schemaName,
          columns,
          primaryKey: t.primaryKey
            ? deserializePrimaryKey(t.primaryKey)
            : undefined,
          foreignKeys: t.foreignKeys.map(deserializeForeignKey),
          uniqueConstraints: t.uniqueConstraints.map(deserializeUnique),
          indexes: t.indexes.map(deserializeIndex),
        });
      });

      const enums = s.enums.map((e: any) => deserializeEnum(e));

      return new Schema({ name: s.name, tables, enums });
    });

    return new DatabaseSchema({ schemas });
  }
}

function serializeColumn(c: Column): any {
  return {
    name: c.name,
    columnType: serializeColumnType(c.columnType),
    isNullable: c.isNullable,
    defaultValue: c.defaultValue
      ? serializeDefaultValue(c.defaultValue)
      : undefined,
    isIdentity: c.isIdentity,
    isArray: c.isArray,
  };
}

function serializeColumnType(ct: ColumnType): any {
  switch (ct.kind) {
    case 'scalar':
      return {
        kind: 'scalar',
        name: ct.name,
        length: ct.length,
        precision: ct.precision,
        scale: ct.scale,
      };
    case 'enum':
      return { kind: 'enum', enumName: ct.enumName };
    case 'array':
      return {
        kind: 'array',
        elementType: serializeColumnType(ct.elementType),
      };
  }
}

function serializeDefaultValue(dv: DefaultValue): any {
  switch (dv.kind) {
    case 'literal':
      return { kind: 'literal', value: dv.value };
    case 'expression':
      return { kind: 'expression', value: dv.value };
    case 'autoincrement':
      return { kind: 'autoincrement' };
  }
}

function serializePrimaryKey(pk: PrimaryKey): any {
  return {
    columnNames: [...pk.columnNames],
    constraintName: pk.constraintName,
  };
}

function serializeForeignKey(fk: ForeignKey): any {
  return {
    columnNames: [...fk.columnNames],
    referencedTable: fk.referencedTable,
    referencedColumns: [...fk.referencedColumns],
    onDelete: fk.onDelete,
    onUpdate: fk.onUpdate,
    constraintName: fk.constraintName,
  };
}

function serializeUnique(uq: UniqueConstraint): any {
  return {
    columnNames: [...uq.columnNames],
    constraintName: uq.constraintName,
  };
}

function serializeIndex(idx: Index): any {
  return {
    columnNames: [...idx.columnNames],
    isUnique: idx.isUnique,
    indexName: idx.indexName,
    where: idx.where,
  };
}

function serializeEnum(e: DatabaseEnum): any {
  return {
    name: e.name,
    values: e.values.map((v) => v.name),
    schemaName: e.schemaName,
  };
}

function deserializeColumn(c: any): Column {
  return new Column({
    name: c.name,
    columnType: deserializeColumnType(c.columnType),
    isNullable: c.isNullable,
    defaultValue: c.defaultValue
      ? deserializeDefaultValue(c.defaultValue)
      : undefined,
    isIdentity: c.isIdentity,
    isArray: c.isArray,
  });
}

function deserializeColumnType(ct: any): ColumnType {
  switch (ct.kind) {
    case 'scalar':
      return scalar(ct.name as ScalarTypeName, {
        length: ct.length,
        precision: ct.precision,
        scale: ct.scale,
      });
    case 'enum':
      return enumType(ct.enumName);
    case 'array':
      return arrayType(deserializeColumnType(ct.elementType));
    default:
      return scalar(ScalarTypeName.TEXT);
  }
}

function deserializeDefaultValue(dv: any): DefaultValue {
  switch (dv.kind) {
    case 'literal':
      return literalDefault(dv.value);
    case 'expression':
      return expressionDefault(dv.value);
    case 'autoincrement':
      return autoincrementDefault();
    default:
      return literalDefault(null);
  }
}

function deserializePrimaryKey(pk: any): PrimaryKey {
  return new PrimaryKey({
    columnNames: pk.columnNames,
    constraintName: pk.constraintName,
  });
}

function deserializeForeignKey(fk: any): ForeignKey {
  return new ForeignKey({
    columnNames: fk.columnNames,
    referencedTable: fk.referencedTable,
    referencedColumns: fk.referencedColumns,
    onDelete: fk.onDelete as ForeignKeyAction,
    onUpdate: fk.onUpdate as ForeignKeyAction,
    constraintName: fk.constraintName,
  });
}

function deserializeUnique(uq: any): UniqueConstraint {
  return new UniqueConstraint({
    columnNames: uq.columnNames,
    constraintName: uq.constraintName,
  });
}

function deserializeIndex(idx: any): Index {
  return new Index({
    columnNames: idx.columnNames,
    isUnique: idx.isUnique,
    indexName: idx.indexName,
    where: idx.where,
  });
}

function deserializeEnum(e: any): DatabaseEnum {
  return new DatabaseEnum({
    name: e.name,
    values: e.values.map((v: string) => new EnumValue({ name: v })),
    schemaName: e.schemaName,
  });
}
