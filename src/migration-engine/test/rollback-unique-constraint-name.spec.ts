import { UniqueConstraint, uniqueConstraintName } from '../domain/models';
import {
  CreateUniqueConstraintOperation,
  DropUniqueConstraintOperation,
} from '../domain/operations/constraint-operations';
import { RollbackGenerator } from '../rollback';
import { createSqlGenerator } from '../services/engine.factory';
import { diff, entity, parseEntities } from './helpers/pipeline';

/**
 * The ROLLBACK of a unique constraint must drop the constraint the UP section created.
 *
 * The bug this pins (2026-10-11): for an unnamed composite `@@unique` the UP statement named the
 * constraint `<table>_<col>_<col>_key` (Prisma's convention), but `RollbackGenerator` built its own
 * fallback, `<table>_key`. The rollback of migration 20261011095954 therefore read
 * `DROP CONSTRAINT IF EXISTS "product_chains_key"`: a no-op that left
 * `product_chains_productId_slug_key` in place. Both now take the name from
 * `uniqueConstraintName`.
 *
 * @example
 * npx vitest run --project unit tools/migration-engine/test/rollback-unique-constraint-name.spec.ts
 */

/** The constraint names a set of SQL statements adds or drops, in order. */
function constraintNames(sql: string, verb: 'ADD' | 'DROP'): string[] {
  const pattern =
    verb === 'ADD'
      ? /ADD CONSTRAINT "([^"]+)" UNIQUE/g
      : /DROP CONSTRAINT IF EXISTS "([^"]+)"/g;
  return [...sql.matchAll(pattern)].map((match) => match[1]);
}

describe('uniqueConstraintName', () => {
  it("builds Prisma's <table>_<columns>_key for an unnamed constraint", () => {
    expect(
      uniqueConstraintName(
        'product_chains',
        new UniqueConstraint({ columnNames: ['productId', 'slug'] }),
      ),
    ).toBe('product_chains_productId_slug_key');
  });

  it('keeps the name a constraint already has', () => {
    expect(
      uniqueConstraintName(
        'products',
        new UniqueConstraint({
          columnNames: ['slug'],
          constraintName: 'products_slug_key',
        }),
      ),
    ).toBe('products_slug_key');
  });
});

describe('RollbackGenerator — unique constraints', () => {
  it('drops an unnamed composite unique constraint by the name the UP statement gave it', () => {
    const create = new CreateUniqueConstraintOperation(
      'product_chains',
      new UniqueConstraint({ columnNames: ['productId', 'slug'] }),
      'gateway',
    );

    expect(new RollbackGenerator().reverse([create])).toEqual([
      new DropUniqueConstraintOperation(
        'product_chains',
        'product_chains_productId_slug_key',
        'gateway',
      ),
    ]);
  });

  it('drops a named unique constraint by its own name', () => {
    const create = new CreateUniqueConstraintOperation(
      'clients',
      new UniqueConstraint({
        columnNames: ['clientIdentity'],
        constraintName: 'clients_clientIdentity_key',
      }),
      'gateway',
    );

    expect(new RollbackGenerator().reverse([create])).toEqual([
      new DropUniqueConstraintOperation(
        'clients',
        'clients_clientIdentity_key',
        'gateway',
      ),
    ]);
  });

  it('the rendered DOWN statement drops exactly the constraint the rendered UP statement adds', () => {
    const create = new CreateUniqueConstraintOperation(
      'product_chains',
      new UniqueConstraint({ columnNames: ['productId', 'slug'] }),
      'gateway',
    );
    const sql = createSqlGenerator();

    const up = sql.generateUp([create]);
    const down = sql.generateDown(new RollbackGenerator().reverse([create]));

    expect(constraintNames(up, 'ADD')).toEqual([
      'product_chains_productId_slug_key',
    ]);
    expect(constraintNames(down, 'DROP')).toEqual(constraintNames(up, 'ADD'));
    expect(down).not.toContain('"product_chains_key"');
  });

  it('end to end, from an entity with `unique: [[a, b]]`: the migration rollback drops the constraint it adds', async () => {
    const base = entity();
    const withSlug = entity({
      fields: [...base.fields, { name: 'slug', type: 'string' }],
    });
    const withUnique = entity({
      fields: withSlug.fields,
      unique: [['name', 'slug']],
    });

    const operations = diff(
      await parseEntities([withSlug]),
      await parseEntities([withUnique]),
    );
    const sql = createSqlGenerator();
    const up = sql.generateUp(operations);
    const down = sql.generateDown(new RollbackGenerator().reverse(operations));

    expect(constraintNames(up, 'ADD')).toEqual(['widgets_name_slug_key']);
    expect(constraintNames(down, 'DROP')).toEqual(['widgets_name_slug_key']);
  });
});
