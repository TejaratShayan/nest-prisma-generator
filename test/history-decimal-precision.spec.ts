import { PrismaGenerator, PrismaModel } from '../src/prisma.generator';
import { EntitySchema } from '../src/types';

/**
 * A history entity with a decimal column (as the plan's reduction percentages, SP-14456), a text
 * column and a date column.
 *
 * The history model must store exactly what the main model stores: a bare `Decimal` would become
 * Postgres `DECIMAL(65,30)`, accept a value the main column then rounds, and diff against the main
 * column on every migration. The other `@db.*` attributes keep being dropped, as before.
 */
const RATE: EntitySchema = {
  name: 'Rate',
  table: 'rates',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'version', type: 'int' },
    { name: 'percent', type: 'decimal', precision: 7, scale: 4 },
    { name: 'note', type: 'text' },
    { name: 'day', type: 'date' },
    { name: 'createdAt', type: 'datetime', default: 'now' },
    { name: 'updatedAt', type: 'datetime' },
  ],
  options: { history: true, softDelete: false },
};

function field(model: PrismaModel, name: string) {
  const found = model.fields.find((f) => f.name === name);
  if (!found) throw new Error(`field ${name} not generated`);
  return found;
}

describe('PrismaGenerator — history decimal precision', () => {
  const generator = new PrismaGenerator({ schema: 'gateway' });

  it('writes the decimal precision and scale on the main model', () => {
    const main = generator.generate(RATE, [RATE]);

    expect(field(main, 'percent').type).toBe('Decimal');
    expect(field(main, 'percent').attributesString).toBe('@db.Decimal(7, 4)');
  });

  it('keeps the same decimal precision and scale on the history model', () => {
    const history = generator.generateHistoryModel(RATE, [RATE]);

    expect(field(history!, 'percent').type).toBe('Decimal');
    expect(field(history!, 'percent').attributesString).toBe(
      '@db.Decimal(7, 4)',
    );
  });

  it('still drops the other @db attributes on the history model (text, date)', () => {
    const main = generator.generate(RATE, [RATE]);
    const history = generator.generateHistoryModel(RATE, [RATE]);

    expect(field(main, 'note').attributesString).toContain('@db.Text');
    expect(field(main, 'day').attributesString).toContain('@db.Date');
    expect(field(history!, 'note').attributesString).toBe('');
    expect(field(history!, 'day').attributesString).toBe('');
  });
});
