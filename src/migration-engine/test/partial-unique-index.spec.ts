import * as path from 'node:path';

import { PrismaGenerator } from '../../prisma.generator';
import { TemplateEngine } from '../../template.engin';
import { EntitySchema } from '../../types';
import { DatabaseDiffer } from '../differ';
import { DatabaseSchema, EMPTY_SCHEMA, Index } from '../domain/models';
import {
  CreateIndexOperation,
  DropIndexOperation,
} from '../domain/operations/index-operations';
import {
  CreateIndexSqlGenerator,
  DropIndexSqlGenerator,
} from '../generators/index-generators';
import { PrismaSchemaParser } from '../parser/prisma-schema-parser';
import { RollbackGenerator } from '../rollback/rollback-generator';
import { SchemaSerializer } from '../services/schema-serializer';

const FACTOR: EntitySchema = {
  name: 'Factor',
  table: 'factors',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'factorId', type: 'string' },
    { name: 'sellerId', type: 'string' },
    { name: 'createdAt', type: 'datetime', default: 'now' },
    { name: 'updatedAt', type: 'datetime' },
  ],
  uniqueWhere: [{ fields: ['factorId'], where: '"deletedAt" IS NULL' }],
  options: { history: false, softDelete: true },
};

const TAG_LINE =
  '@uniqueWhere {"name":"factors_factorId_partial_key","fields":["factorId"],"where":"\\"deletedAt\\" IS NULL"}';

function prismaSchema(documentation: string[], factorIdMap = ''): string {
  const docs = documentation.map((line) => `/// ${line}\n`).join('');
  return `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  schemas  = ["gateway"]
}

${docs}model Factor {
  id String @id
  factorId String${factorIdMap}
  sellerId String
  deletedAt DateTime?

  @@schema("gateway")
  @@map("factors")
}
`;
}

async function parse(documentation: string[], factorIdMap = '') {
  return new PrismaSchemaParser().parseContent(
    prismaSchema(documentation, factorIdMap),
  );
}

function factorsTable(schema: DatabaseSchema) {
  const table = schema.getSchema('gateway')?.getTable('factors');
  if (!table) throw new Error('factors table not parsed');
  return table;
}

const PARTIAL = new Index({
  columnNames: ['factorId'],
  isUnique: true,
  indexName: 'factors_factorId_partial_key',
  where: '"deletedAt" IS NULL',
});

describe('uniqueWhere — Prisma generator', () => {
  const generator = new PrismaGenerator({ schema: 'gateway' });

  it('writes one @uniqueWhere doc line per partial index, with the default name', () => {
    const model = generator.generate(FACTOR, [FACTOR]);

    expect(model.documentation).toEqual([TAG_LINE]);
    expect(model.modelAttributes).toEqual([]);
  });

  it('keeps an explicit name and trims the predicate', () => {
    const model = generator.generate(
      {
        ...FACTOR,
        uniqueWhere: [
          {
            fields: ['factorId', 'sellerId'],
            where: '  "deletedAt" IS NULL  ',
            name: 'factors_live_key',
          },
        ],
      },
      [],
    );

    expect(model.documentation).toEqual([
      '@uniqueWhere {"name":"factors_live_key","fields":["factorId","sellerId"],"where":"\\"deletedAt\\" IS NULL"}',
    ]);
  });

  it('an entity without uniqueWhere has no documentation', () => {
    const model = generator.generate({ ...FACTOR, uniqueWhere: undefined }, []);

    expect(model.documentation).toEqual([]);
  });

  it('renders the doc lines as /// comments right above the model', () => {
    const model = generator.generate(FACTOR, [FACTOR]);
    const rendered = new TemplateEngine().render(
      path.resolve(__dirname, '../../templates/model.hbs'),
      model,
    );

    // Line endings follow the checkout, so the comparison must not depend on them.
    const normalised = rendered.replace(/\r\n/g, '\n');
    expect(normalised.startsWith(`/// ${TAG_LINE}\nmodel Factor {`)).toBe(true);
  });

  it('refuses an unknown field', () => {
    expect(() =>
      generator.generate(
        { ...FACTOR, uniqueWhere: [{ fields: ['nope'], where: 'true' }] },
        [],
      ),
    ).toThrow('unknown field(s) nope');
  });

  it('allows deletedAt only when the entity soft-deletes', () => {
    const entity: EntitySchema = {
      ...FACTOR,
      uniqueWhere: [{ fields: ['deletedAt'], where: 'true' }],
    };

    expect(() => generator.generate(entity, [])).not.toThrow();
    expect(() =>
      generator.generate({ ...entity, options: { softDelete: false } }, []),
    ).toThrow('unknown field(s) deletedAt');
  });

  it('refuses empty fields and an empty predicate', () => {
    expect(() =>
      generator.generate(
        { ...FACTOR, uniqueWhere: [{ fields: [], where: 'true' }] },
        [],
      ),
    ).toThrow('fields is empty');
    expect(() =>
      generator.generate(
        { ...FACTOR, uniqueWhere: [{ fields: ['factorId'], where: '  ' }] },
        [],
      ),
    ).toThrow('where is empty');
  });

  it('refuses a name Postgres would truncate', () => {
    expect(() =>
      generator.generate(
        {
          ...FACTOR,
          uniqueWhere: [
            { fields: ['factorId'], where: 'true', name: 'x'.repeat(64) },
          ],
        },
        [],
      ),
    ).toThrow('longer than 63 characters');
  });
});

describe('uniqueWhere — migration engine', () => {
  it('the parser turns the doc line into a partial unique index', async () => {
    const table = factorsTable(await parse([TAG_LINE]));

    expect(table.indexes).toEqual([PARTIAL]);
  });

  it('the parser uses the database column name of a mapped field', async () => {
    const table = factorsTable(
      await parse(
        [
          '@uniqueWhere {"name":"factors_factor_id_partial_key","fields":["factorId"],"where":"true"}',
        ],
        ' @map("factor_id")',
      ),
    );

    expect(table.indexes[0].columnNames).toEqual(['factor_id']);
  });

  it('the parser ignores other doc lines', async () => {
    const table = factorsTable(await parse(['A factor of a seller.']));

    expect(table.indexes).toEqual([]);
  });

  it.each([
    ['malformed JSON', '@uniqueWhere {nope'],
    ['a missing where', '@uniqueWhere {"name":"n","fields":["factorId"]}'],
    ['empty fields', '@uniqueWhere {"name":"n","fields":[],"where":"true"}'],
    [
      'an unknown column',
      '@uniqueWhere {"name":"n","fields":["ghost"],"where":"true"}',
    ],
  ])('the parser fails the migration on %s', async (_label, line) => {
    await expect(parse([line])).rejects.toThrow('@uniqueWhere');
  });

  it('a new partial index is created, and its rollback drops it', async () => {
    const differ = new DatabaseDiffer();
    const oldSchema = await parse([]);
    const newSchema = await parse([TAG_LINE]);

    const ops = differ.diff(oldSchema, newSchema);

    expect(ops).toEqual([
      new CreateIndexOperation('factors', PARTIAL, 'gateway'),
    ]);
    expect(new RollbackGenerator().reverse(ops)).toEqual([
      new DropIndexOperation(
        'factors_factorId_partial_key',
        'factors',
        'gateway',
      ),
    ]);
  });

  it('a table created with a partial index gets the index too', async () => {
    const ops = new DatabaseDiffer().diff(
      EMPTY_SCHEMA,
      await parse([TAG_LINE]),
    );

    expect(ops).toContainEqual(
      new CreateIndexOperation('factors', PARTIAL, 'gateway'),
    );
  });

  it('a changed predicate is a drop and a create; the rollback restores the old one', async () => {
    const differ = new DatabaseDiffer();
    const oldSchema = await parse([TAG_LINE]);
    const newSchema = await parse([
      '@uniqueWhere {"name":"factors_factorId_partial_key","fields":["factorId"],"where":"\\"sellerId\\" IS NOT NULL"}',
    ]);

    const ops = differ.diff(oldSchema, newSchema);

    expect(ops.map((op) => op.kind)).toEqual(['drop_index', 'create_index']);
    const rollback = new RollbackGenerator().reverse(ops);
    expect(rollback).toContainEqual(
      new CreateIndexOperation('factors', PARTIAL, 'gateway'),
    );
  });

  it('an unchanged partial index produces no operation', async () => {
    const ops = new DatabaseDiffer().diff(
      await parse([TAG_LINE]),
      await parse([TAG_LINE]),
    );

    expect(ops).toEqual([]);
  });

  it('a removed partial index is dropped, and its rollback recreates it', async () => {
    const ops = new DatabaseDiffer().diff(
      await parse([TAG_LINE]),
      await parse([]),
    );

    expect(ops).toEqual([
      new DropIndexOperation(
        'factors_factorId_partial_key',
        'factors',
        'gateway',
        PARTIAL,
      ),
    ]);
    expect(new RollbackGenerator().reverse(ops)).toEqual([
      new CreateIndexOperation('factors', PARTIAL, 'gateway'),
    ]);
  });

  it('the SQL creates a schema-qualified unique index with its WHERE', () => {
    const sql = new CreateIndexSqlGenerator().generate(
      new CreateIndexOperation('factors', PARTIAL, 'gateway'),
    );

    expect(sql.replace(/\s+/g, ' ')).toBe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "factors_factorId_partial_key" ON "gateway"."factors" ( "factorId" ) WHERE "deletedAt" IS NULL;',
    );
  });

  it('the SQL of a full index has no WHERE', () => {
    const sql = new CreateIndexSqlGenerator().generate(
      new CreateIndexOperation(
        'factors',
        new Index({ columnNames: ['sellerId'], isUnique: false }),
        'gateway',
      ),
    );

    expect(sql.replace(/\s+/g, ' ')).toBe(
      'CREATE INDEX IF NOT EXISTS "factors_sellerId_idx" ON "gateway"."factors" ( "sellerId" );',
    );
  });

  it('the drop is qualified with the schema the index lives in', () => {
    expect(
      new DropIndexSqlGenerator().generate(
        new DropIndexOperation(
          'factors_factorId_partial_key',
          'factors',
          'gateway',
        ),
      ),
    ).toBe('DROP INDEX IF EXISTS "gateway"."factors_factorId_partial_key";');
  });

  it('the snapshot keeps the predicate across a save and a load', async () => {
    const serializer = new SchemaSerializer();
    const restored = serializer.deserialize(
      serializer.serialize(await parse([TAG_LINE])),
    );

    expect(factorsTable(restored).indexes).toEqual([PARTIAL]);
  });
});
