import { LEGACY_MIGRATION_SETTING, PrismaGenerator } from '../src/prisma.generator';
import { EntitySchema } from '../src/types';

/** A history entity shaped like `factors`: soft delete, a createdAt and a plain column. */
const INVOICE: EntitySchema = {
  name: 'Invoice',
  table: 'invoices',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'version', type: 'int' },
    { name: 'amount', type: 'bigint' },
    { name: 'createdAt', type: 'datetime', default: 'now' },
    { name: 'updatedAt', type: 'datetime' },
  ],
  options: { history: true, softDelete: true },
};

/** A history entity with no createdAt column at all. */
const TAG: EntitySchema = {
  name: 'Tag',
  table: 'tags',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'version', type: 'int' },
    { name: 'label', type: 'string' },
  ],
  options: { history: true, softDelete: false },
};

/** The body of the history → main upsert function the generator writes for `entity`. */
function upsertFunction(entity: EntitySchema): string {
  const sql = new PrismaGenerator({ schema: 'gateway' }).generateTriggers(entity);
  const start = sql.indexOf('CREATE FUNCTION upsert_');
  const end = sql.indexOf('$$ LANGUAGE plpgsql;', start);
  return sql.slice(start, end);
}

describe('PrismaGenerator.generateTriggers — history upsert', () => {
  it('names the main table current_row so the existing row can be read on conflict', () => {
    expect(upsertFunction(INVOICE)).toContain(
      'INSERT INTO gateway.invoices AS current_row ("id", "version", "amount", "createdAt", "updatedAt", "deletedAt")',
    );
  });

  it('keeps the stored createdAt only while the legacy migration flag is on', () => {
    expect(upsertFunction(INVOICE)).toContain(
      `"createdAt" = CASE WHEN current_setting('${LEGACY_MIGRATION_SETTING}', true) = 'on' THEN current_row."createdAt" ELSE EXCLUDED."createdAt" END`,
    );
  });

  it('still copies every other column from the new history row', () => {
    const fn = upsertFunction(INVOICE);
    expect(fn).toContain('"amount" = EXCLUDED."amount"');
    expect(fn).toContain('"updatedAt" = EXCLUDED."updatedAt"');
    expect(fn).toContain('"deletedAt" = EXCLUDED."deletedAt"');
    expect(fn).not.toContain('"createdAt" = EXCLUDED."createdAt",');
  });

  it('never writes the primary key in the update list', () => {
    expect(upsertFunction(INVOICE)).not.toContain('"id" = EXCLUDED."id"');
  });

  it('writes no CASE for an entity without a createdAt column', () => {
    const fn = upsertFunction(TAG);
    expect(fn).not.toContain(LEGACY_MIGRATION_SETTING);
    expect(fn).toContain('"label" = EXCLUDED."label"');
  });

  it('reads the setting with missing_ok, so a session that never set it gets the normal update', () => {
    expect(LEGACY_MIGRATION_SETTING).toBe('gateway.legacy_migration');
    expect(upsertFunction(INVOICE)).toContain(
      `current_setting('gateway.legacy_migration', true)`,
    );
  });
});
