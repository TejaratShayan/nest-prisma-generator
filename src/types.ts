export interface EntitySchema {
  name: string;
  table: string;
  enums?: EntityEnum[];

  fields: EntityField[];
  relations?: EntityRelation[];

  unique?: string[][];
  /**
   * Partial unique indexes: unique only among the rows the predicate matches, e.g.
   * `[{ fields: ['factorId'], where: '"deletedAt" IS NULL' }]`. Prisma cannot express them, so the
   * client does not know them (no findUnique by them); only the migration creates them.
   */
  uniqueWhere?: EntityPartialUnique[];
  options?: EntityOptions;
}

export interface EntityPartialUnique {
  /** Field names of this entity, in index order. */
  fields: string[];
  /** Raw SQL predicate, written with the database column names. */
  where: string;
  /** Default `<table>_<fields joined by _>_partial_key`. At most 63 characters (Postgres). */
  name?: string;
}

export interface EntityEnum {
  name: string;
  values: string[];
}

export interface EntityField {
  name: string;
  type: FieldType;

  enumName?: string;

  primary?: boolean;
  unique?: boolean;
  nullable?: boolean;

  default?: DefaultValue;

  length?: number;
  precision?: number;
  scale?: number;

  index?: boolean;
}

export interface EntityRelation {
  name: string;

  type: RelationType;

  target: string;

  foreignKey?: string;
  foreignKeyType?: FieldType;

  mappedBy?: string;
  inversedBy?: string;

  onDelete?: RelationAction;
  onUpdate?: RelationAction;
}

export interface EntityOptions {
  timestamps?: boolean;
  softDelete?: boolean;

  history?: boolean;

  schema?: string;

  uniqueFields?: string[][];
}

export type HistoryOperation = 'INSERT' | 'UPDATE' | 'DELETE';

export type FieldType =
  | 'string'
  | 'text'
  | 'boolean'
  | 'int'
  | 'bigint'
  | 'float'
  | 'decimal'
  | 'uuid'
  | 'date'
  | 'datetime'
  | 'json'
  | 'enum';

export type DefaultValue =
  'uuid' | 'now' | 'autoincrement' | string | number | boolean;

export type RelationType =
  'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many';

export type RelationAction =
  'Cascade' | 'Restrict' | 'NoAction' | 'SetNull' | 'SetDefault';
