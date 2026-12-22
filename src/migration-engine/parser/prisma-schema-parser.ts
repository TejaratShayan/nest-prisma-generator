import * as fs from 'node:fs';

import { getDMMF } from '@prisma/internals';

import {
  Column,
  DatabaseEnum,
  DatabaseSchema,
  EnumValue,
  ForeignKey,
  ForeignKeyAction,
  Index,
  PrimaryKey,
  Schema,
  Table,
  UniqueConstraint,
} from '../domain/models';
import { FieldMapper } from './field-mapper';
import { TypeMapper } from './type-mapper';

/** Must match UNIQUE_WHERE_DOC_TAG in generators/prisma.generator.ts. */
export const UNIQUE_WHERE_DOC_TAG = '@uniqueWhere';

/** Must match INDEX_DOC_TAG in generators/prisma.generator.ts. */
export const INDEX_DOC_TAG = '@index';

const SPLIT_LINES = /\r?\n/;

export interface SchemaParser {
  parse(schemaPath: string): Promise<DatabaseSchema>;

  parseContent(content: string): Promise<DatabaseSchema>;
}

export class PrismaSchemaParser implements SchemaParser {
  private readonly fieldMapper: FieldMapper;
  private readonly typeMapper: TypeMapper;
  private readonly defaultSchema: string;

  constructor(opts?: {
    fieldMapper?: FieldMapper;
    typeMapper?: TypeMapper;
    defaultSchema?: string;
  }) {
    this.typeMapper = opts?.typeMapper ?? new TypeMapper();
    this.fieldMapper = opts?.fieldMapper ?? new FieldMapper();
    this.defaultSchema = opts?.defaultSchema ?? 'public';
  }

  async parse(schemaPath: string): Promise<DatabaseSchema> {
    const content = fs.readFileSync(schemaPath, 'utf8');
    return this.parseContent(content);
  }

  async parseContent(content: string): Promise<DatabaseSchema> {
    const dmmf = await getDMMF({ datamodel: content });

    const enums = this.mapEnums(dmmf);
    const enumNames = new Set(enums.map((e) => e.name));
    const tables = this.mapModels(dmmf, enumNames);
    const schemas = this.groupBySchema(tables, enums);

    return new DatabaseSchema({ schemas });
  }

  private mapEnums(dmmf: any): DatabaseEnum[] {
    return (dmmf.datamodel.enums ?? []).map(
      (e: any) =>
        new DatabaseEnum({
          name: e.name,
          values: e.values.map((v: any) => new EnumValue({ name: v.name })),
          schemaName: e.schema ?? this.defaultSchema,
        }),
    );
  }

  private mapModels(dmmf: any, enumNames: Set<string>): Table[] {
    const allModels = dmmf.datamodel.models ?? [];

    return allModels.map((model: any) => {
      const columns = this.mapColumns(model, enumNames);
      const primaryKey = this.mapPrimaryKey(model);
      const foreignKeys = this.mapForeignKeys(model, allModels);
      const uniqueConstraints = this.mapUniqueConstraints(model);
      const indexes = [
        ...this.mapIndexes(model),
        ...this.mapPartialUniqueIndexes(model),
      ];

      return new Table({
        name: model.dbName ?? model.name,
        logicalName: model.name,
        schemaName: model.schema ?? undefined,
        columns,
        primaryKey,
        foreignKeys,
        uniqueConstraints,
        indexes,
      });
    });
  }

  private mapColumns(model: any, enumNames: Set<string>): Column[] {
    const columns: Column[] = [];

    for (const field of model.fields) {
      if (field.kind === 'object') continue;

      columns.push(this.fieldMapper.mapScalarField(field, enumNames));
    }

    return columns;
  }

  private mapPrimaryKey(model: any): PrimaryKey | undefined {
    const pkField = model.fields?.find((f: any) => f.isId);

    if (pkField) {
      const dbName = pkField.dbName ?? pkField.databaseName ?? pkField.name;
      return new PrimaryKey({
        columnNames: [dbName],
        constraintName: `${model.dbName ?? model.name}_pkey`,
      });
    }

    const compound = model.primaryKey;
    if (compound && compound.fields?.length > 0) {
      return new PrimaryKey({
        columnNames: compound.fields,
        constraintName: compound.name,
      });
    }

    return undefined;
  }

  private mapForeignKeys(model: any, allModels: any[]): ForeignKey[] {
    const fks: ForeignKey[] = [];

    for (const field of model.fields) {
      if (field.kind !== 'object') continue;
      if (!field.relationFromFields || field.relationFromFields.length === 0)
        continue;

      const refModel = allModels.find((m: any) => m.name === field.type);

      fks.push(
        new ForeignKey({
          columnNames: field.relationFromFields,
          referencedTable: refModel?.dbName ?? field.type,
          referencedColumns: field.relationToFields ?? [],
          onDelete: this.mapForeignKeyAction(field.relationOnDelete),
          onUpdate: this.mapForeignKeyAction(field.relationOnUpdate),
          constraintName: `${model.dbName ?? model.name}_${field.relationFromFields[0]}_fkey`,
        }),
      );
    }

    return fks;
  }

  private mapUniqueConstraints(model: any): UniqueConstraint[] {
    const constraints: UniqueConstraint[] = [];

    for (const field of model.fields) {
      if (field.isUnique && field.kind !== 'object') {
        const dbName = field.dbName ?? field.databaseName ?? field.name;
        constraints.push(
          new UniqueConstraint({
            columnNames: [dbName],
            constraintName: `${model.dbName ?? model.name}_${dbName}_key`,
          }),
        );
      }
    }

    for (const uniqueField of model.uniqueFields ?? []) {
      constraints.push(
        new UniqueConstraint({
          columnNames: uniqueField,
        }),
      );
    }

    for (const uniqueIndex of model.uniqueIndexes ?? []) {
      if (uniqueIndex.name && uniqueIndex.fields) {
        constraints.push(
          new UniqueConstraint({
            columnNames: uniqueIndex.fields,
            constraintName: uniqueIndex.name,
          }),
        );
      }
    }

    return constraints;
  }

  /**
   * Plain indexes come from the model's `/// @index {name, fields}` comment lines.
   *
   * They do NOT come from `model.indexes`: `getDMMF` has no such property — it exposes
   * `uniqueIndexes` and nothing else — so `@@index(...)` is invisible to this parser. Reading it
   * from the DMMF returned an empty list for every model, which is why no `index: true` in
   * `tools/schemas/` ever became a real index until 2026-09-21.
   */
  private mapIndexes(model: any): Index[] {
    return this.docTagLines(model, INDEX_DOC_TAG).map((json) => {
      const { name, fields } = this.parseDocTag(model, INDEX_DOC_TAG, json);
      if (
        typeof name !== 'string' ||
        !name ||
        !Array.isArray(fields) ||
        fields.length === 0 ||
        !fields.every((f) => typeof f === 'string')
      ) {
        throw new Error(`${model.name}: invalid ${INDEX_DOC_TAG}: ${json}`);
      }
      return new Index({
        columnNames: this.toColumnNames(
          model,
          INDEX_DOC_TAG,
          fields as string[],
        ),
        isUnique: false,
        indexName: name,
      });
    });
  }

  /** The `{json}` part of every `/// <tag> {json}` line on the model. */
  private docTagLines(model: any, tag: string): string[] {
    const documentation: string =
      typeof model.documentation === 'string' ? model.documentation : '';

    return documentation
      .split(SPLIT_LINES)
      .map((line) => line.trim())
      .filter((line) => line.startsWith(`${tag} `))
      .map((line) => line.slice(tag.length).trim());
  }

  /** A malformed tag fails the migration instead of being silently skipped. */
  private parseDocTag(
    model: any,
    tag: string,
    json: string,
  ): { name?: unknown; fields?: unknown; where?: unknown } {
    try {
      return (JSON.parse(json) ?? {}) as {
        name?: unknown;
        fields?: unknown;
        where?: unknown;
      };
    } catch {
      throw new Error(`${model.name}: malformed ${tag}: ${json}`);
    }
  }

  /** Field names as the DATABASE knows them; a mapped column is `dbName` in the DMMF. */
  private toColumnNames(model: any, tag: string, fields: string[]): string[] {
    return fields.map((fieldName) => {
      const field = model.fields.find((f: any) => f.name === fieldName);
      if (!field || field.kind === 'object') {
        throw new Error(
          `${model.name}: ${tag} names unknown column ${fieldName}`,
        );
      }
      return field.dbName ?? field.name;
    });
  }

  /**
   * Partial unique indexes come from the model's `/// @uniqueWhere {name, fields, where}` comment
   * lines, which the generator writes (Prisma has no syntax for them). A malformed line fails the
   * migration instead of being skipped.
   */
  private mapPartialUniqueIndexes(model: any): Index[] {
    const documentation: string =
      typeof model.documentation === 'string' ? model.documentation : '';

    return documentation
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith(`${UNIQUE_WHERE_DOC_TAG} `))
      .map((line) => {
        const json = line.slice(UNIQUE_WHERE_DOC_TAG.length).trim();
        let parsed: unknown;
        try {
          parsed = JSON.parse(json);
        } catch {
          throw new Error(
            `${model.name}: malformed ${UNIQUE_WHERE_DOC_TAG}: ${json}`,
          );
        }
        const { name, fields, where } = (parsed ?? {}) as {
          name?: unknown;
          fields?: unknown;
          where?: unknown;
        };
        if (
          typeof name !== 'string' ||
          !name ||
          typeof where !== 'string' ||
          !where ||
          !Array.isArray(fields) ||
          fields.length === 0 ||
          !fields.every((f) => typeof f === 'string')
        ) {
          throw new Error(
            `${model.name}: invalid ${UNIQUE_WHERE_DOC_TAG}: ${json}`,
          );
        }
        const columnNames = (fields as string[]).map((fieldName) => {
          const field = model.fields.find((f: any) => f.name === fieldName);
          if (!field || field.kind === 'object') {
            throw new Error(
              `${model.name}: ${UNIQUE_WHERE_DOC_TAG} names unknown column ${fieldName}`,
            );
          }
          // DMMF names a mapped column `dbName`.
          return field.dbName ?? field.name;
        });
        return new Index({
          columnNames,
          isUnique: true,
          indexName: name,
          where,
        });
      });
  }

  private mapForeignKeyAction(action?: string): ForeignKeyAction {
    switch (action) {
      case 'Cascade':
        return ForeignKeyAction.CASCADE;
      case 'Restrict':
        return ForeignKeyAction.RESTRICT;
      case 'NoAction':
        return ForeignKeyAction.NO_ACTION;
      case 'SetNull':
        return ForeignKeyAction.SET_NULL;
      case 'SetDefault':
        return ForeignKeyAction.SET_DEFAULT;
      default:
        return ForeignKeyAction.NO_ACTION;
    }
  }

  private groupBySchema(tables: Table[], enums: DatabaseEnum[]): Schema[] {
    const schemaMap = new Map<
      string,
      { tables: Table[]; enums: DatabaseEnum[] }
    >();

    for (const table of tables) {
      const sName = table.schemaName ?? 'public';
      if (!schemaMap.has(sName)) {
        schemaMap.set(sName, { tables: [], enums: [] });
      }
      schemaMap.get(sName)!.tables.push(table);
    }

    for (const enumDef of enums) {
      const sName = enumDef.schemaName ?? 'public';
      if (!schemaMap.has(sName)) {
        schemaMap.set(sName, { tables: [], enums: [] });
      }
      schemaMap.get(sName)!.enums.push(enumDef);
    }

    return [...schemaMap.entries()].map(
      ([name, data]) =>
        new Schema({ name, tables: data.tables, enums: data.enums }),
    );
  }
}
