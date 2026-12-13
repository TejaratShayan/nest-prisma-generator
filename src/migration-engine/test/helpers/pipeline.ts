import * as path from 'node:path';

import { PrismaGenerator } from '../../../prisma.generator';
import { TemplateEngine } from '../../../template.engin';
import { EntitySchema } from '../../../types';
import { DatabaseDiffer } from '../../differ';
import { DatabaseSchema, EMPTY_SCHEMA, Table } from '../../domain/models';
import { MigrationOperation } from '../../domain/operations';
import {
  createParser,
  createSqlGenerator,
} from '../../services/engine.factory';

const TEMPLATES = path.resolve(__dirname, '../../../templates');

/**
 * The whole chain `npm run schema` runs, in memory:
 *
 *     defineEntity  ->  PrismaGenerator  ->  schema.prisma  ->  PrismaSchemaParser  ->  diff  ->  SQL
 *
 * Testing the chain rather than its halves is the point. Every bug this suite was written for
 * lived in the SEAM: the generator wrote something the parser could not read back, so each half
 * looked correct on its own and the migration came out wrong. `@@index` was exactly that — see
 * `pipeline.spec.ts`.
 */

/** The `schema.prisma` text the generator would write for these entities. */
export function renderSchema(entities: EntitySchema[]): string {
  const generator = new PrismaGenerator({ schema: 'gateway' });
  const engine = new TemplateEngine();

  const enums = generator.generateEnums(entities);
  const models = entities.flatMap((entity) => {
    const rendered = [generator.generate(entity, entities)];
    const history = generator.generateHistoryModel(entity, entities);
    if (history) {
      rendered.push(history);
    }
    return rendered;
  });

  const modelsText = models
    .map((model) => engine.render(`${TEMPLATES}/model.hbs`, model))
    .join('\n\n');

  return engine.render(`${TEMPLATES}/schema.hbs`, {
    schema: generator.schema,
    enums: enums || null,
    models: modelsText,
  });
}

/** What the migration engine understands those entities to be. */
export async function parseEntities(
  entities: EntitySchema[],
): Promise<DatabaseSchema> {
  return createParser('gateway').parseContent(renderSchema(entities));
}

export function diff(
  from: DatabaseSchema | undefined,
  to: DatabaseSchema,
): MigrationOperation[] {
  return new DatabaseDiffer().diff(from ?? EMPTY_SCHEMA, to);
}

/** The UP SQL for going from one set of entities to another. */
export async function migrationSql(
  from: EntitySchema[] | null,
  to: EntitySchema[],
): Promise<string> {
  const before = from === null ? EMPTY_SCHEMA : await parseEntities(from);
  const after = await parseEntities(to);
  return createSqlGenerator().generateUp(diff(before, after));
}

export function tableOf(schema: DatabaseSchema, table: string): Table {
  const found = schema.getSchema('gateway')?.getTable(table);
  if (!found) {
    throw new Error(`table ${table} was not parsed`);
  }
  return found;
}

/** A minimal entity, so each test states only what it is actually about. */
export function entity(overrides: Partial<EntitySchema> = {}): EntitySchema {
  return {
    name: 'Widget',
    table: 'widgets',
    fields: [
      { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
      { name: 'version', type: 'int' },
      { name: 'name', type: 'string' },
      { name: 'createdAt', type: 'datetime', default: 'now' },
      { name: 'updatedAt', type: 'datetime' },
    ],
    options: { history: false, softDelete: false },
    ...overrides,
  };
}
