import { PrismaGenerator, PrismaModel } from '../src/prisma.generator';
import { EntitySchema } from '../src/types';

/** A history entity with one required and one nullable foreign key. */
const LINE: EntitySchema = {
  name: 'Line',
  table: 'lines',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'version', type: 'int' },
    { name: 'orderId', type: 'uuid', index: true },
    { name: 'noteId', type: 'uuid', nullable: true },
    { name: 'createdAt', type: 'datetime', default: 'now' },
    { name: 'updatedAt', type: 'datetime' },
  ],
  relations: [
    {
      name: 'order',
      type: 'many-to-one',
      target: 'Order',
      foreignKey: 'orderId',
      onDelete: 'Restrict',
      onUpdate: 'Cascade',
    },
    {
      name: 'note',
      type: 'many-to-one',
      target: 'Note',
      foreignKey: 'noteId',
      onDelete: 'Restrict',
      onUpdate: 'Cascade',
    },
  ],
  options: { history: true, softDelete: false },
};

const ORDER: EntitySchema = {
  name: 'Order',
  table: 'orders',
  fields: [{ name: 'id', type: 'uuid', primary: true, default: 'uuid' }],
  relations: [
    { name: 'lines', type: 'one-to-many', target: 'Line', mappedBy: 'order' },
  ],
  options: { history: false, softDelete: false },
};

const NOTE: EntitySchema = {
  name: 'Note',
  table: 'notes',
  fields: [{ name: 'id', type: 'uuid', primary: true, default: 'uuid' }],
  relations: [
    { name: 'lines', type: 'one-to-many', target: 'Line', mappedBy: 'note' },
  ],
  options: { history: false, softDelete: false },
};

const ALL = [LINE, ORDER, NOTE];

function field(model: PrismaModel, name: string) {
  const found = model.fields.find((f) => f.name === name);
  if (!found) throw new Error(`field ${name} not generated`);
  return found;
}

describe('PrismaGenerator — history foreign key nullability', () => {
  const generator = new PrismaGenerator({ schema: 'gateway' });

  it('keeps a nullable foreign key nullable in the history model, as in the main model', () => {
    const main = generator.generate(LINE, ALL);
    const history = generator.generateHistoryModel(LINE, ALL);

    expect(field(main, 'noteId').nullable).toBe(true);
    expect(field(history!, 'noteId').nullable).toBe(true);
  });

  it('keeps a required foreign key required in the history model', () => {
    const history = generator.generateHistoryModel(LINE, ALL);

    expect(field(history!, 'orderId').nullable).toBe(false);
  });

  it('writes the history foreign keys as plain scalars, with no relation attribute', () => {
    const history = generator.generateHistoryModel(LINE, ALL);

    expect(field(history!, 'noteId').attributesString).toBe('');
    expect(field(history!, 'orderId').attributesString).toBe('');
  });
});
