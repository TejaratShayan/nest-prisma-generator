import * as path from 'node:path';

import { PrismaSchemaParser } from '../src/migration-engine/parser/prisma-schema-parser';
import { PrismaGenerator, PrismaModel } from '../src/prisma.generator';
import { TemplateEngine } from '../src/template.engin';
import { EntitySchema } from '../src/types';

/** Points to Subscription twice (buyer and seller), and to Note once. */
const ORDER: EntitySchema = {
  name: 'Order',
  table: 'orders',
  fields: [
    { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
    { name: 'buyerSubscriptionId', type: 'uuid', index: true },
    { name: 'sellerSubscriptionId', type: 'uuid', index: true },
    { name: 'noteId', type: 'uuid', nullable: true },
  ],
  relations: [
    {
      name: 'buyerSubscription',
      type: 'many-to-one',
      target: 'Subscription',
      foreignKey: 'buyerSubscriptionId',
      onDelete: 'Restrict',
      onUpdate: 'Cascade',
    },
    {
      name: 'sellerSubscription',
      type: 'many-to-one',
      target: 'Subscription',
      foreignKey: 'sellerSubscriptionId',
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
  options: { history: false, softDelete: false },
};

const SUBSCRIPTION: EntitySchema = {
  name: 'Subscription',
  table: 'subscriptions',
  fields: [{ name: 'id', type: 'uuid', primary: true, default: 'uuid' }],
  relations: [
    {
      name: 'buyerOrders',
      type: 'one-to-many',
      target: 'Order',
      mappedBy: 'buyerSubscription',
    },
    {
      name: 'sellerOrders',
      type: 'one-to-many',
      target: 'Order',
      mappedBy: 'sellerSubscription',
    },
  ],
  options: { history: false, softDelete: false },
};

const NOTE: EntitySchema = {
  name: 'Note',
  table: 'notes',
  fields: [{ name: 'id', type: 'uuid', primary: true, default: 'uuid' }],
  relations: [
    { name: 'orders', type: 'one-to-many', target: 'Order', mappedBy: 'note' },
  ],
  options: { history: false, softDelete: false },
};

const ALL = [ORDER, SUBSCRIPTION, NOTE];

function field(model: PrismaModel, name: string) {
  const found = model.fields.find((f) => f.name === name);
  if (!found) throw new Error(`field ${name} not generated`);
  return found;
}

function render(models: PrismaModel[]): string {
  const template = path.resolve(__dirname, '../src/templates/model.hbs');
  const engine = new TemplateEngine();
  return `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  schemas  = ["gateway"]
}

${models.map((model) => engine.render(template, model)).join('\n')}
`;
}

describe('PrismaGenerator — two relations to the same target', () => {
  const generator = new PrismaGenerator({ schema: 'gateway' });

  it('names each owning relation Source_relation', () => {
    const order = generator.generate(ORDER, ALL);

    expect(field(order, 'buyerSubscription').attributesString).toBe(
      '@relation("Order_buyerSubscription", fields: [buyerSubscriptionId], references: [id], onDelete: Restrict, onUpdate: Cascade)',
    );
    expect(field(order, 'sellerSubscription').attributesString).toBe(
      '@relation("Order_sellerSubscription", fields: [sellerSubscriptionId], references: [id], onDelete: Restrict, onUpdate: Cascade)',
    );
  });

  it('gives each back side the name of the relation it maps', () => {
    const subscription = generator.generate(SUBSCRIPTION, ALL);

    expect(field(subscription, 'buyerOrders').attributesString).toBe(
      '@relation("Order_buyerSubscription")',
    );
    expect(field(subscription, 'sellerOrders').attributesString).toBe(
      '@relation("Order_sellerSubscription")',
    );
  });

  it('leaves a single relation to a target unnamed, on both sides, as before', () => {
    const order = generator.generate(ORDER, ALL);
    const note = generator.generate(NOTE, ALL);

    expect(field(order, 'note').attributesString).toBe(
      '@relation(fields: [noteId], references: [id], onDelete: Restrict, onUpdate: Cascade)',
    );
    expect(field(note, 'orders').attributesString).toBe('');
  });

  it('names the owning side even when allEntities does not list the entity itself', () => {
    const order = generator.generate(ORDER, [SUBSCRIPTION, NOTE]);

    expect(field(order, 'buyerSubscription').attributesString).toContain(
      '"Order_buyerSubscription"',
    );
  });

  it('keeps naming a relation to a history table as before', () => {
    const audited: EntitySchema = {
      name: 'Rule',
      table: 'rules',
      fields: [{ name: 'id', type: 'uuid', primary: true, default: 'uuid' }],
      options: { history: true, softDelete: true },
    };
    const source: EntitySchema = {
      name: 'Usage',
      table: 'usages',
      fields: [
        { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
        { name: 'ruleHistoryId', type: 'uuid' },
      ],
      relations: [
        {
          name: 'rule',
          type: 'many-to-one',
          target: 'RuleHistory',
          foreignKey: 'ruleHistoryId',
          onDelete: 'Restrict',
          onUpdate: 'Cascade',
        },
      ],
      options: { history: false, softDelete: false },
    };

    const usage = generator.generate(source, [audited, source]);

    expect(field(usage, 'rule').attributesString).toBe(
      '@relation("Usage_rule", fields: [ruleHistoryId], references: [historyId], onDelete: Restrict, onUpdate: Cascade)',
    );
  });

  it('the rendered schema is accepted by Prisma, which refuses ambiguous relations', async () => {
    const schema = render(ALL.map((entity) => generator.generate(entity, ALL)));

    const parsed = await new PrismaSchemaParser().parseContent(schema);

    const orders = parsed.getSchema('gateway')?.getTable('orders');
    expect(orders).toBeDefined();
  });

  it('control: the same schema without the names is refused by Prisma', async () => {
    const unnamed = ALL.map((entity) => {
      const model = generator.generate(entity, ALL);
      return {
        ...model,
        fields: model.fields.map((f) => {
          const attributesString = f.attributesString
            .replace(/@relation\("[^"]+"\)/, '')
            .replace(/@relation\("[^"]+", /, '@relation(');
          return { ...f, attributesString, attributes: [attributesString] };
        }),
      };
    });

    await expect(
      new PrismaSchemaParser().parseContent(render(unnamed)),
    ).rejects.toThrow();
  });
});
