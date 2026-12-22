import * as fs from 'node:fs';
import * as path from 'node:path';

import { EntityPartialUnique, EntitySchema } from './types';

/** Prefix of the `///` model comment that carries one partial unique index to the migration engine. */
export const UNIQUE_WHERE_DOC_TAG = '@uniqueWhere';

/**
 * Plain indexes travel as a model comment too, for a blunter reason than partial uniques: Prisma
 * understands `@@index`, but `getDMMF` does not expose it, so the migration parser cannot read it
 * back out. Without this tag every `index: true` is decorative — which is exactly what it was
 * until 2026-09-21. See migration-engine/test/pipeline.spec.ts.
 */
export const INDEX_DOC_TAG = '@index';

/** Postgres truncates longer identifiers, which would break the rollback DROP INDEX. */
const MAX_IDENTIFIER_LENGTH = 63;

/**
 * Session setting the example-product legacy migration turns on with `SET LOCAL` inside each of its
 * transactions. While it reads `'on'`, a history → main upsert keeps the main row's stored
 * `createdAt` instead of copying the new history row's, so the migrated legacy date survives the
 * later history versions the migration itself writes. Outside those transactions (every normal
 * Gateway write) the setting is unset and the upsert behaves exactly as before. Read with
 * `missing_ok`, so a session that never set it gets `NULL`, not an error.
 *
 * @example
 * // inside a migration transaction, before the first write
 * await tx.$executeRawUnsafe(`SELECT set_config('${LEGACY_MIGRATION_SETTING}', 'on', true)`);
 */
export const LEGACY_MIGRATION_SETTING = 'gateway.legacy_migration';

/** Alias of the main table inside the upsert, so `ON CONFLICT` can read the stored row. */
const CURRENT_ROW = 'current_row';

export interface BaseHistoryConfig {
  tableSuffix: string;
  fields: EntitySchema['fields'];
  modelAttributes: string[];
  triggers: {
    preventDirectWrite: boolean;
    autoVersion: boolean;
    upsert: boolean;
    deferrableFk: boolean;
  };
}

export interface PrismaModel {
  name: string;
  table: string;
  schema: string;
  fields: PrismaField[];
  modelAttributes: string[];
  /** Lines of the `///` comment above the model; DMMF hands them to the migration engine. */
  documentation: string[];
}

export interface PrismaField {
  name: string;
  type: string;
  attributes: string[];
  attributesString: string;
  nullable: boolean;
}

export interface PrismaGeneratorOptions {
  /** PostgreSQL schema, supplied by the consumer. */
  schema: string;
  schemasDir?: string;
  legacyMigrationSetting?: string;
}

export class PrismaGenerator {
  readonly schema: string;
  readonly legacyMigrationSetting: string;
  private readonly schemasDir?: string;

  constructor(options: PrismaGeneratorOptions) {
    this.schema = options.schema;
    if (typeof this.schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(this.schema)) {
      throw new Error('Invalid PostgreSQL schema identifier');
    }
    this.schemasDir = options.schemasDir;
    this.legacyMigrationSetting = options.legacyMigrationSetting ?? `${this.schema}.legacy_migration`;
    if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)+$/.test(this.legacyMigrationSetting)) {
      throw new Error('Invalid legacy migration setting');
    }
  }

  private get sqlSchema(): string {
    return this.schema === 'gateway' ? 'gateway' : `"${this.schema}"`;
  }
  generate(entity: EntitySchema, allEntities: EntitySchema[]): PrismaModel {
    const fields: PrismaField[] = [];

    const relationFkNames = new Set(
      (entity.relations || [])
        .filter((r) => !r.mappedBy)
        .map((r) => r.foreignKey || `${r.name}Id`),
    );

    for (const f of entity.fields) {
      if (relationFkNames.has(f.name)) continue;
      fields.push(this.mapField(f));
    }

    const historyTargets = this.historyTargetNames(allEntities);
    const namedPairs = this.namedRelationPairs([...allEntities, entity]);
    for (const r of entity.relations || []) {
      const mapped = this.mapRelation(
        r,
        entity.name,
        historyTargets,
        namedPairs,
      );
      if (mapped.scalar) {
        const fkField = entity.fields.find(
          (f) => f.name === (r.foreignKey || `${r.name}Id`),
        );
        if (fkField?.nullable) {
          mapped.scalar.nullable = true;
          mapped.relation.nullable = true;
        }
        fields.push(mapped.scalar);
      }
      fields.push(mapped.relation);
    }

    if (entity.options?.history) {
      fields.push({
        name: 'historyEntries',
        type: `${entity.name}History[]`,
        attributes: [],
        attributesString: '',
        nullable: false,
      });
    }

    if (entity.options?.softDelete && !fields.some((f) => f.name === 'deletedAt')) {
      fields.push({
        name: 'deletedAt',
        type: 'DateTime',
        attributes: [],
        attributesString: '',
        nullable: true,
      });
    }

    const modelAttributes: string[] = [];

    const indexFields = entity.fields.filter((f) => f.index && !f.primary);
    for (const f of indexFields) {
      modelAttributes.push(`@@index([${f.name}])`);
    }

    const uniqueCombos = [
      ...(entity.unique || []),
      ...(entity.options?.uniqueFields || []),
    ];
    for (const combo of uniqueCombos) {
      modelAttributes.push(`@@unique([${combo.join(', ')}])`);
    }

    return {
      name: entity.name,
      table: entity.table,
      schema: this.schema,
      fields,
      modelAttributes,
      documentation: [
        ...this.indexDocs(entity),
        ...this.partialUniqueDocs(entity),
      ],
    };
  }

  generateHistoryModel(
    entity: EntitySchema,
    allEntities: EntitySchema[],
  ): PrismaModel | null {
    if (!entity.options?.history) return null;

    const base = this.loadBaseHistoryConfig();
    const pkField = this.getPkField(entity);
    const historyTable = `${entity.table}${base.tableSuffix}`;

    const fields: PrismaField[] = [];

    for (const bf of base.fields) {
      const mapped = this.mapField(bf);
      fields.push(mapped);
    }

    const baseFieldNames = new Set(base.fields.map((bf) => bf.name));
    const relationFkNames = new Set(
      (entity.relations || [])
        .filter((r) => !r.mappedBy)
        .map((r) => r.foreignKey || `${r.name}Id`),
    );

    for (const f of entity.fields) {
      if (baseFieldNames.has(f.name)) continue;
      if (relationFkNames.has(f.name)) continue;

      const mapped = this.mapField(f);

      if (f.primary) {
        mapped.name = 'entityId';
        mapped.attributes = [];
        mapped.attributesString = '';
      } else {
        // A decimal keeps its precision and scale: a bare `Decimal` is Postgres DECIMAL(65,30),
        // which would take a value the main column then rounds.
        mapped.attributes = mapped.attributes.filter(
          (a) =>
            !a.startsWith('@unique') &&
            (!a.startsWith('@db.') || a.startsWith('@db.Decimal(')) &&
            !a.startsWith('@id') &&
            !a.startsWith('@default'),
        );
        mapped.attributesString = mapped.attributes.join(' ');
      }

      fields.push(mapped);
    }

    if (entity.options?.softDelete && !fields.some((f) => f.name === 'deletedAt')) {
      fields.push({
        name: 'deletedAt',
        type: 'DateTime',
        attributes: [],
        attributesString: '',
        nullable: true,
      });
    }

    const historyTargets = this.historyTargetNames(allEntities);
    const namedPairs = this.namedRelationPairs([...allEntities, entity]);
    for (const r of entity.relations || []) {
      if (r.mappedBy) continue;
      const { scalar } = this.mapRelation(
        r,
        entity.name,
        historyTargets,
        namedPairs,
      );
      if (!scalar) continue;
      scalar.attributes = [];
      scalar.attributesString = '';
      // Same nullability as the main model: a nullable FK stays nullable in history.
      const fkField = entity.fields.find(
        (f) => f.name === (r.foreignKey || `${r.name}Id`),
      );
      if (fkField?.nullable) scalar.nullable = true;
      fields.push(scalar);
    }

    fields.push({
      name: 'entity',
      type: entity.name,
      attributes: [
        `@relation(fields: [entityId], references: [${pkField.name}], onDelete: Restrict, onUpdate: Cascade)`,
      ],
      attributesString: `@relation(fields: [entityId], references: [${pkField.name}], onDelete: Restrict, onUpdate: Cascade)`,
      nullable: false,
    });

    const historyModelName = `${entity.name}History`;
    for (const source of allEntities) {
      for (const r of source.relations || []) {
        if (r.mappedBy) continue;
        if (r.target !== historyModelName) continue;

        const relationName = `${source.name}_${r.name}`;
        const backFieldName = `${this.lowerFirst(source.name)}${this.upperFirst(
          r.name,
        )}`;
        fields.push({
          name: backFieldName,
          type: `${source.name}[]`,
          attributes: [`@relation("${relationName}")`],
          attributesString: `@relation("${relationName}")`,
          nullable: false,
        });
      }
    }

    return {
      name: `${entity.name}History`,
      table: historyTable,
      schema: this.schema,
      fields,
      modelAttributes: base.modelAttributes,
      documentation: [],
    };
  }

  loadBaseHistoryConfig(): BaseHistoryConfig {
    const configPath = this.schemasDir ? path.join(this.schemasDir, '.base-history.json') : undefined;
    if (!configPath || !fs.existsSync(configPath)) {
      return {
        tableSuffix: '_histories',
        fields: [
          { name: 'historyId', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'version', type: 'int' },
          { name: 'funcName', type: 'string' },
          { name: 'idempotencyKey', type: 'uuid', unique: true },
          { name: 'createdAt', type: 'datetime', default: 'now' },
          { name: 'createdBy', type: 'string', nullable: true },
          { name: 'operation', type: 'enum', enumName: 'HistoryOperation' },
        ],
        modelAttributes: ['@@unique([entityId, version])'],
        triggers: {
          preventDirectWrite: true,
          autoVersion: true,
          upsert: true,
          deferrableFk: true,
        },
      };
    }
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  generateEnums(entities: EntitySchema[]): string {
    const seen = new Set<string>();
    const allEnums: { name: string; values: string[] }[] = [];

    for (const entity of entities) {
      for (const e of entity.enums || []) {
        if (!seen.has(e.name)) {
          seen.add(e.name);
          allEnums.push(e);
        }
      }
    }

    const hasHistory = entities.some((e) => e.options?.history);
    if (hasHistory && !seen.has('HistoryOperation')) {
      allEnums.push({
        name: 'HistoryOperation',
        values: ['INSERT', 'UPDATE', 'DELETE'],
      });
    }

    if (allEnums.length === 0) return '';

    return allEnums
      .map((e) => {
        const vals = e.values.map((v) => `  ${v}`).join('\n');
        return `enum ${e.name} {\n${vals}\n\n  @@schema("${this.schema}")\n}`;
      })
      .join('\n\n');
  }

  /**
   * The SQL that makes a history entity's main table follow its `_histories` table: direct writes
   * to the main table are refused, every history row gets the next version, and every history row
   * is upserted into the main table.
   *
   * The upsert copies every column of the new history row, except `createdAt` while the session
   * setting `LEGACY_MIGRATION_SETTING` is `'on'` (only the example-product migration sets it, with
   * `SET LOCAL`): then the stored `createdAt` is kept, so a migrated legacy date survives the
   * migration's own later versions.
   *
   * @param entity - An entity declared with `options.history: true`.
   * @returns The trigger SQL, ready to embed in a migration.
   *
   * @example
   * const sql = new PrismaGenerator().generateTriggers(factorEntity);
   * // '... INSERT INTO gateway.items AS current_row (...) ... ON CONFLICT ("id") DO UPDATE SET ...'
   */
  generateTriggers(entity: EntitySchema): string {
    const table = entity.table;
    const base = this.loadBaseHistoryConfig();
    const historyTable = `${table}${base.tableSuffix}`;
    const entitySnake = this.toSnakeCase(entity.name);

    const pkField = this.getPkField(entity);

    const scalarColumns: string[] = [];

    for (const f of entity.fields) {
      scalarColumns.push(f.name);
    }

    const seen = new Set(scalarColumns);
    for (const r of entity.relations || []) {
      if (r.mappedBy) continue;
      const fkName = r.foreignKey || `${r.name}Id`;
      if (!seen.has(fkName)) {
        scalarColumns.push(fkName);
        seen.add(fkName);
      }
    }

    if (entity.options?.softDelete && !seen.has('deletedAt')) {
      scalarColumns.push('deletedAt');
      seen.add('deletedAt');
    }

    const columnList = scalarColumns.map((c) => `"${c}"`).join(', ');
    const valueList = scalarColumns
      .map((c) => (c === pkField.name ? 'NEW."entityId"' : `NEW."${c}"`))
      .join(', ');

    const nonPkColumns = scalarColumns.filter((c) => c !== pkField.name);
    const conflictAction =
      nonPkColumns.length === 0
        ? 'DO NOTHING;'
        : `DO UPDATE SET\n${nonPkColumns
            .map((c) =>
              c === 'createdAt'
                ? `    "createdAt" = CASE WHEN current_setting('${this.legacyMigrationSetting}', true) = 'on' THEN ${CURRENT_ROW}."createdAt" ELSE EXCLUDED."createdAt" END`
                : `    "${c}" = EXCLUDED."${c}"`,
            )
            .join(',\n')};`;

    return `-- ============================================================
-- Triggers for: ${entity.name}
-- ============================================================

SET search_path TO ${this.sqlSchema};

-- Make FK deferrable so version-1 INSERT works
DO $$
DECLARE
  _fk text;
BEGIN
  SELECT conname INTO _fk FROM pg_constraint
  WHERE conrelid = '${historyTable}'::regclass AND contype = 'f';
  IF _fk IS NOT NULL THEN
    EXECUTE format('ALTER TABLE %I ALTER CONSTRAINT %I DEFERRABLE INITIALLY DEFERRED', '${historyTable}', _fk);
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_prevent_${table}_insert ON ${table};
DROP TRIGGER IF EXISTS trg_prevent_${table}_update ON ${table};
DROP TRIGGER IF EXISTS trg_prevent_${table}_delete ON ${table};
DROP FUNCTION IF EXISTS prevent_direct_${table}_write;

CREATE FUNCTION prevent_direct_${table}_write()
RETURNS TRIGGER AS $$
BEGIN
  IF pg_trigger_depth() = 1 THEN
    RAISE EXCEPTION 'Direct writes to % are not allowed. Use % instead.', TG_TABLE_NAME, '${historyTable}';
  END IF;
  -- a BEFORE DELETE trigger that answers NULL (NEW) silently cancels the delete
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_${table}_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION prevent_direct_${table}_write();
CREATE TRIGGER trg_prevent_${table}_update BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION prevent_direct_${table}_write();
CREATE TRIGGER trg_prevent_${table}_delete BEFORE DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION prevent_direct_${table}_write();

DROP TRIGGER IF EXISTS trg_${entitySnake}_history_version ON ${historyTable};
DROP FUNCTION IF EXISTS auto_version_${entitySnake}_histories;

CREATE FUNCTION auto_version_${entitySnake}_histories()
RETURNS TRIGGER AS $$
BEGIN
  SELECT COALESCE(MAX(version), 0) + 1 INTO NEW."version"
  FROM ${this.sqlSchema}.${historyTable}
  WHERE "entityId" = NEW."entityId";
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_${entitySnake}_history_version BEFORE INSERT ON ${historyTable} FOR EACH ROW EXECUTE FUNCTION auto_version_${entitySnake}_histories();

DROP TRIGGER IF EXISTS trg_${entitySnake}_history_upsert ON ${historyTable};
DROP FUNCTION IF EXISTS upsert_${entitySnake}_from_history;

CREATE FUNCTION upsert_${entitySnake}_from_history()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO ${this.sqlSchema}.${table} AS ${CURRENT_ROW} (${columnList})
  VALUES (${valueList})
  ON CONFLICT ("${pkField.name}") ${conflictAction}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_${entitySnake}_history_upsert AFTER INSERT ON ${historyTable} FOR EACH ROW EXECUTE FUNCTION upsert_${entitySnake}_from_history();
`;
  }

  generateAllTriggers(entities: EntitySchema[]): string {
    return entities
      .filter((e) => e.options?.history)
      .map((e) => this.generateTriggers(e))
      .join('\n\n');
  }

  /**
   * One `@index {json}` line per plain index. `@@index` is still written for Prisma's own sake;
   * this is what the migration parser reads, because `getDMMF` drops `@@index` entirely.
   */
  private indexDocs(entity: EntitySchema): string[] {
    return entity.fields
      .filter((field) => field.index && !field.primary)
      .map((field) => {
        const name = `${entity.table}_${field.name}_idx`;
        if (name.length > MAX_IDENTIFIER_LENGTH) {
          throw new Error(
            `${entity.name}.${field.name}: index name "${name}" is longer than ${MAX_IDENTIFIER_LENGTH} characters; shorten the table or field name`,
          );
        }
        return `${INDEX_DOC_TAG} ${JSON.stringify({
          name,
          fields: [field.name],
        })}`;
      });
  }

  /**
   * One `@uniqueWhere {json}` line per partial unique index. Prisma has no syntax for a partial
   * index, so it travels as a model comment. It is refused here when it names an unknown field, has
   * no predicate, or its name is too long for Postgres.
   */
  private partialUniqueDocs(entity: EntitySchema): string[] {
    const known = new Set(entity.fields.map((f) => f.name));
    for (const r of entity.relations || []) {
      if (!r.mappedBy) {
        known.add(r.foreignKey || `${r.name}Id`);
      }
    }
    if (entity.options?.softDelete) known.add('deletedAt');

    return (entity.uniqueWhere || []).map((partial: EntityPartialUnique) => {
      if (partial.fields.length === 0) {
        throw new Error(`${entity.name}.uniqueWhere: fields is empty`);
      }
      const unknown = partial.fields.filter((f) => !known.has(f));
      if (unknown.length > 0) {
        throw new Error(
          `${entity.name}.uniqueWhere: unknown field(s) ${unknown.join(', ')}`,
        );
      }
      if (!partial.where || !partial.where.trim()) {
        throw new Error(
          `${entity.name}.uniqueWhere [${partial.fields.join(', ')}]: where is empty`,
        );
      }
      const name =
        partial.name ??
        `${entity.table}_${partial.fields.join('_')}_partial_key`;
      if (name.length > MAX_IDENTIFIER_LENGTH) {
        throw new Error(
          `${entity.name}.uniqueWhere: index name "${name}" is longer than ${MAX_IDENTIFIER_LENGTH} characters; set a shorter name`,
        );
      }
      return `${UNIQUE_WHERE_DOC_TAG} ${JSON.stringify({
        name,
        fields: partial.fields,
        where: partial.where.trim(),
      })}`;
    });
  }

  private mapField(field: EntitySchema['fields'][number]): PrismaField {
    const attrs = this.mapAttributes(field);
    return {
      name: field.name,
      type: this.mapType(field.type, field.enumName),
      attributes: attrs,
      attributesString: attrs.join(' '),
      nullable: !!field.nullable,
    };
  }

  private mapType(type: string, enumName?: string): string {
    if (type === 'enum' && enumName) {
      return enumName;
    }

    switch (type) {
      case 'uuid':
      case 'string':
      case 'text':
        return 'String';
      case 'boolean':
        return 'Boolean';
      case 'int':
        return 'Int';
      case 'bigint':
        return 'BigInt';
      case 'float':
        return 'Float';
      case 'decimal':
        return 'Decimal';
      case 'datetime':
      case 'date':
        return 'DateTime';
      case 'json':
        return 'Json';
      default:
        throw new Error(`Unknown type: ${type}`);
    }
  }

  private mapAttributes(field: EntitySchema['fields'][number]): string[] {
    const attrs: string[] = [];

    if (field.primary) attrs.push('@id');
    if (field.unique) attrs.push('@unique');

    if (field.default === 'uuid') {
      attrs.push('@default(uuid())');
    } else if (field.default === 'now') {
      attrs.push('@default(now())');
    } else if (field.default === 'autoincrement') {
      attrs.push('@default(autoincrement())');
    } else if (typeof field.default === 'string') {
      if (field.type === 'enum') {
        attrs.push(`@default(${field.default})`);
      } else {
        attrs.push(`@default(${JSON.stringify(field.default)})`);
      }
    } else if (typeof field.default === 'number') {
      attrs.push(`@default(${field.default})`);
    } else if (typeof field.default === 'boolean') {
      attrs.push(`@default(${field.default})`);
    }

    if (field.length && field.type === 'string') {
      attrs.push(`@db.VarChar(${field.length})`);
    }

    if (field.type === 'text') {
      attrs.push('@db.Text');
    }

    if (field.type === 'date') {
      attrs.push('@db.Date');
    }

    if (
      field.precision !== undefined &&
      field.scale !== undefined &&
      field.type === 'decimal'
    ) {
      attrs.push(`@db.Decimal(${field.precision}, ${field.scale})`);
    }

    return attrs;
  }

  private mapRelation(
    rel: NonNullable<EntitySchema['relations']>[number],
    sourceEntityName: string,
    historyTargets: Set<string>,
    namedPairs: Set<string>,
  ): {
    scalar: PrismaField | null;
    relation: PrismaField;
  } {
    const fkName = rel.foreignKey || `${rel.name}Id`;
    const fkType = rel.foreignKeyType || 'uuid';

    if (rel.mappedBy) {
      // The owning side is `rel.target`; its relation `rel.mappedBy` carries the name.
      const attributes = namedPairs.has(
        this.relationPairKey(rel.target, sourceEntityName),
      )
        ? [`@relation("${rel.target}_${rel.mappedBy}")`]
        : [];
      const relation: PrismaField = {
        name: rel.name,
        type: `${rel.target}[]`,
        attributes,
        attributesString: attributes.join(' '),
        nullable: false,
      };
      return { scalar: null, relation };
    }

    const scalar: PrismaField = {
      name: fkName,
      type: this.mapType(fkType),
      attributes: [],
      attributesString: '',
      nullable: false,
    };

    const isHistoryTarget = historyTargets.has(rel.target);
    const isNamed =
      isHistoryTarget ||
      namedPairs.has(this.relationPairKey(sourceEntityName, rel.target));

    const parts: string[] = [];
    if (isNamed) {
      parts.push(`"${sourceEntityName}_${rel.name}"`);
    }
    parts.push(`fields: [${fkName}]`);
    parts.push(`references: [${isHistoryTarget ? 'historyId' : 'id'}]`);

    if (rel.onDelete) parts.push(`onDelete: ${rel.onDelete}`);
    if (rel.onUpdate) parts.push(`onUpdate: ${rel.onUpdate}`);

    const relation: PrismaField = {
      name: rel.name,
      type: rel.target,
      attributes: [`@relation(${parts.join(', ')})`],
      attributesString: `@relation(${parts.join(', ')})`,
      nullable: false,
    };

    return { scalar, relation };
  }

  /**
   * Source → target pairs where the source points to the same target more than once (e.g. a buyer
   * and a seller subscription). Prisma needs a name on each such relation, and on its back side.
   */
  private namedRelationPairs(allEntities: EntitySchema[]): Set<string> {
    const pairs = new Set<string>();
    const seen = new Set<string>();
    for (const entity of allEntities) {
      if (seen.has(entity.name)) continue;
      seen.add(entity.name);
      const counts = new Map<string, number>();
      for (const r of entity.relations || []) {
        if (r.mappedBy) continue;
        counts.set(r.target, (counts.get(r.target) ?? 0) + 1);
      }
      for (const [target, count] of counts) {
        if (count > 1) pairs.add(this.relationPairKey(entity.name, target));
      }
    }
    return pairs;
  }

  private relationPairKey(source: string, target: string): string {
    return `${source}->${target}`;
  }

  private historyTargetNames(allEntities: EntitySchema[]): Set<string> {
    return new Set(
      allEntities
        .filter((e) => e.options?.history)
        .map((e) => `${e.name}History`),
    );
  }

  private lowerFirst(str: string): string {
    return str.charAt(0).toLowerCase() + str.slice(1);
  }

  private upperFirst(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  private getPkField(entity: EntitySchema): EntitySchema['fields'][number] {
    const pk = entity.fields.find((f) => f.primary);
    if (!pk) throw new Error(`Entity ${entity.name} must have a primary key`);
    return pk;
  }

  private toSnakeCase(str: string): string {
    return str
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
      .replace(/^_/, '');
  }
}
