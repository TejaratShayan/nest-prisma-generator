import { EntitySchema } from '../../types';
import {
  entity,
  migrationSql,
  parseEntities,
  renderSchema,
  tableOf,
} from './helpers/pipeline';

/**
 * The SEAM tests: `defineEntity` -> schema.prisma -> parser -> differ -> SQL.
 *
 * Each half of this engine can be right while the chain is wrong, and that is where every bug it
 * has shipped actually lived. `@@index` is the example that hurt: the generator wrote it, the
 * parser could not read it back, and so no `index: true` in `tools/schemas/` ever became a real
 * index — for the whole life of the project, silently.
 */
describe('schema pipeline', () => {
  describe('a new table', () => {
    it('creates it with every column, in a schema-qualified statement', async () => {
      const sql = await migrationSql(null, [entity()]);

      expect(sql).toContain('CREATE TABLE "gateway"."widgets"');
      expect(sql).toContain('"id" TEXT NOT NULL');
      expect(sql).toContain('"version" INTEGER NOT NULL');
      expect(sql).toContain('"name" TEXT NOT NULL');
      expect(sql).toContain('"createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()');
    });

    it('gives it its primary key', async () => {
      const sql = await migrationSql(null, [entity()]);

      expect(sql).toContain('PRIMARY KEY ("id")');
    });

    it('marks a nullable field nullable and a required one NOT NULL', async () => {
      const sql = await migrationSql(null, [
        entity({
          fields: [
            ...entity().fields,
            { name: 'note', type: 'string', nullable: true },
          ],
        }),
      ]);

      expect(sql).toMatch(/"note" TEXT(?! NOT NULL)/);
    });
  });

  /**
   * The SQL is formatted across several lines, so `CREATE INDEX` never appears as two adjacent
   * words. Asserting the adjacent form would make a `not.toContain` pass for the wrong reason.
   */
  const CREATES_AN_INDEX = /CREATE\s+INDEX/;

  describe('indexes', () => {
    const indexed = entity({
      fields: [
        { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
        { name: 'version', type: 'int' },
        { name: 'ownerId', type: 'uuid', index: true },
        { name: 'createdAt', type: 'datetime', default: 'now' },
        { name: 'updatedAt', type: 'datetime' },
      ],
    });

    it('writes @@index into the prisma schema', async () => {
      expect(renderSchema([indexed])).toContain('@@index([ownerId])');
    });

    /**
     * The regression test for the bug this suite was written after. `getDMMF` does not expose
     * `@@index` at all, so the parser has to read it from somewhere else — see the `@index` doc
     * tag, which mirrors how `@uniqueWhere` already works.
     */
    it('parses that index back out of the schema', async () => {
      const parsed = await parseEntities([indexed]);

      const names = tableOf(parsed, 'widgets').indexes.map(
        (i) => i.columnNames,
      );
      expect(names).toContainEqual(['ownerId']);
    });

    it('CREATES the index — an `index: true` that renders no SQL is worthless', async () => {
      const sql = await migrationSql(null, [indexed]);

      expect(sql).toMatch(CREATES_AN_INDEX);
      expect(sql).toContain('"widgets_ownerId_idx"');
      expect(sql).toContain('"gateway"."widgets"');
    });

    it('does not index a field that did not ask for one', async () => {
      const sql = await migrationSql(null, [entity()]);

      expect(sql).not.toMatch(CREATES_AN_INDEX);
    });

    it('never indexes the primary key, which already has one', async () => {
      const sql = await migrationSql(null, [
        entity({
          fields: [
            {
              name: 'id',
              type: 'uuid',
              primary: true,
              default: 'uuid',
              index: true,
            },
            { name: 'version', type: 'int' },
            { name: 'createdAt', type: 'datetime', default: 'now' },
            { name: 'updatedAt', type: 'datetime' },
          ],
        }),
      ]);

      expect(sql).not.toMatch(CREATES_AN_INDEX);
    });

    it('adds an index to a table that already exists', async () => {
      const sql = await migrationSql(
        [entity()],
        [
          entity({
            fields: entity().fields.map((f) =>
              f.name === 'name' ? { ...f, index: true } : f,
            ),
          }),
        ],
      );

      expect(sql).toMatch(CREATES_AN_INDEX);
      expect(sql).not.toContain('CREATE TABLE');
    });

    it('drops an index that was taken away', async () => {
      const withIndex = entity({
        fields: entity().fields.map((f) =>
          f.name === 'name' ? { ...f, index: true } : f,
        ),
      });
      const sql = await migrationSql([withIndex], [entity()]);

      expect(sql).toMatch(/DROP\s+INDEX/);
    });
  });

  describe('unique constraints', () => {
    const unique = entity({
      fields: entity().fields.map((f) =>
        f.name === 'name' ? { ...f, unique: true } : f,
      ),
    });

    it('adds a unique constraint for a unique field', async () => {
      const sql = await migrationSql(null, [unique]);

      expect(sql).toContain('UNIQUE ("name")');
    });

    it('adds a composite unique for a declared combination', async () => {
      const sql = await migrationSql(null, [
        entity({
          fields: [...entity().fields, { name: 'ownerId', type: 'uuid' }],
          unique: [['name', 'ownerId']],
        }),
      ]);

      expect(sql).toMatch(/UNIQUE \("name", ?"ownerId"\)/);
    });

    it('drops a unique constraint that was taken away', async () => {
      const sql = await migrationSql([unique], [entity()]);

      expect(sql).toContain('DROP CONSTRAINT');
    });
  });

  describe('partial unique indexes', () => {
    const partial = entity({
      fields: [...entity().fields, { name: 'ownerId', type: 'uuid' }],
      uniqueWhere: [{ fields: ['ownerId'], where: '"deletedAt" IS NULL' }],
      options: { history: true, softDelete: true },
    });

    it('survives the round trip and carries its predicate into the SQL', async () => {
      const sql = await migrationSql(null, [partial]);

      // The generator formats a statement across several lines, so the words are matched apart.
      expect(sql).toMatch(/UNIQUE INDEX[\s\S]*widgets_ownerId_partial_key/);
      expect(sql).toContain('"deletedAt" IS NULL');
    });
  });

  describe('enums', () => {
    const withEnum: EntitySchema = entity({
      fields: [
        ...entity().fields,
        { name: 'status', type: 'enum', enumName: 'WidgetStatus' },
      ],
      enums: [{ name: 'WidgetStatus', values: ['DRAFT', 'READY'] }],
    });

    it('creates the type before the table that uses it', async () => {
      const sql = await migrationSql(null, [withEnum]);

      expect(sql).toContain('CREATE TYPE');
      expect(sql.indexOf('CREATE TYPE')).toBeLessThan(
        sql.indexOf('CREATE TABLE'),
      );
    });

    it('adds a new value to an existing type rather than recreating it', async () => {
      const extended: EntitySchema = {
        ...withEnum,
        enums: [{ name: 'WidgetStatus', values: ['DRAFT', 'READY', 'DONE'] }],
      };

      const sql = await migrationSql([withEnum], [extended]);

      expect(sql).toContain('ADD VALUE');
      expect(sql).not.toContain('DROP TYPE');
    });
  });

  describe('history and soft delete', () => {
    const historic = entity({
      options: { history: true, softDelete: true },
    });

    it('creates the history table beside the entity', async () => {
      const sql = await migrationSql(null, [historic]);

      expect(sql).toContain('"gateway"."widgets"');
      expect(sql).toContain('_histories');
    });

    it('gives the soft-deleting entity its deletedAt', async () => {
      const sql = await migrationSql(null, [historic]);

      expect(sql).toContain('"deletedAt"');
    });

    it('leaves deletedAt off an entity that does not soft delete', async () => {
      const sql = await migrationSql(null, [entity()]);

      expect(sql).not.toContain('"deletedAt"');
    });
  });

  describe('columns on an existing table', () => {
    it('adds a new column without touching the table', async () => {
      const sql = await migrationSql(
        [entity()],
        [
          entity({
            fields: [
              ...entity().fields,
              { name: 'note', type: 'string', nullable: true },
            ],
          }),
        ],
      );

      expect(sql).toContain('ADD COLUMN "note"');
      expect(sql).not.toContain('CREATE TABLE');
    });

    it('drops a column that was removed', async () => {
      const sql = await migrationSql(
        [
          entity({
            fields: [...entity().fields, { name: 'note', type: 'string' }],
          }),
        ],
        [entity()],
      );

      expect(sql).toContain('DROP COLUMN IF EXISTS "note"');
    });

    it('alters a column whose type changed', async () => {
      const sql = await migrationSql(
        [entity()],
        [
          entity({
            fields: entity().fields.map((f) =>
              f.name === 'name' ? { ...f, type: 'int' as const } : f,
            ),
          }),
        ],
      );

      expect(sql).toMatch(/ALTER COLUMN "name"[\s\S]*TYPE/);
    });

    it('alters a column that became nullable', async () => {
      const sql = await migrationSql(
        [entity()],
        [
          entity({
            fields: entity().fields.map((f) =>
              f.name === 'name' ? { ...f, nullable: true } : f,
            ),
          }),
        ],
      );

      expect(sql).toContain('DROP NOT NULL');
    });

    it('emits nothing at all when nothing changed', async () => {
      const sql = await migrationSql([entity()], [entity()]);

      expect(sql.trim()).toBe('');
    });
  });
});
