import { PrismaGenerator } from '../src/prisma.generator';
import { EntitySchema, FieldType } from '../src/types';

/**
 * `defineEntity` -> a Prisma model. The half of the chain that writes; `migration-engine`'s
 * `pipeline.spec.ts` covers the half that reads it back, which is where they can disagree.
 */
describe('PrismaGenerator', () => {
  const generator = new PrismaGenerator({ schema: 'gateway' });

  function widget(overrides: Partial<EntitySchema> = {}): EntitySchema {
    return {
      name: 'Widget',
      table: 'widgets',
      fields: [
        { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
        { name: 'name', type: 'string' },
      ],
      options: { history: false, softDelete: false },
      ...overrides,
    };
  }

  function fieldNamed(entity: EntitySchema, name: string) {
    const model = generator.generate(entity, [entity]);
    const field = model.fields.find((f) => f.name === name);
    if (!field) {
      throw new Error(`field ${name} was not generated`);
    }
    return field;
  }

  describe('field types', () => {
    it.each([
      ['uuid', 'String'],
      ['string', 'String'],
      ['int', 'Int'],
      ['bigint', 'BigInt'],
      ['boolean', 'Boolean'],
      ['datetime', 'DateTime'],
    ] as Array<[FieldType, string]>)('maps %s to %s', (type, prismaType) => {
      const field = fieldNamed(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'value', type },
          ],
        }),
        'value',
      );

      expect(field.type).toBe(prismaType);
    });

    it('maps an enum field to its enum type', () => {
      const field = fieldNamed(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'status', type: 'enum', enumName: 'WidgetStatus' },
          ],
          enums: [{ name: 'WidgetStatus', values: ['DRAFT'] }],
        }),
        'status',
      );

      expect(field.type).toBe('WidgetStatus');
    });
  });

  describe('nullability and defaults', () => {
    it('marks a nullable field nullable', () => {
      expect(
        fieldNamed(
          widget({
            fields: [
              { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
              { name: 'note', type: 'string', nullable: true },
            ],
          }),
          'note',
        ).nullable,
      ).toBe(true);
    });

    it('leaves a required field required', () => {
      expect(fieldNamed(widget(), 'name').nullable).toBe(false);
    });

    it('renders a now() default', () => {
      const field = fieldNamed(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'createdAt', type: 'datetime', default: 'now' },
          ],
        }),
        'createdAt',
      );

      expect(field.attributesString).toContain('@default(now())');
    });

    it('renders a literal default', () => {
      const field = fieldNamed(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'active', type: 'boolean', default: false },
          ],
        }),
        'active',
      );

      expect(field.attributesString).toContain('@default(false)');
    });

    it('marks the primary key', () => {
      expect(fieldNamed(widget(), 'id').attributesString).toContain('@id');
    });
  });

  describe('model attributes', () => {
    it('writes @@index for an indexed field', () => {
      const model = generator.generate(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'ownerId', type: 'uuid', index: true },
          ],
        }),
        [],
      );

      expect(model.modelAttributes).toContain('@@index([ownerId])');
    });

    /**
     * `@@index` alone is not enough: `getDMMF` does not expose it, so the migration parser reads
     * the doc tag instead. The generator must write BOTH, and this is the guard for it.
     */
    it('writes an @index doc line beside it, which is what the parser reads', () => {
      const model = generator.generate(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'ownerId', type: 'uuid', index: true },
          ],
        }),
        [],
      );

      expect(model.documentation).toContain(
        '@index {"name":"widgets_ownerId_idx","fields":["ownerId"]}',
      );
    });

    it('does not index the primary key, which already has one', () => {
      const model = generator.generate(
        widget({
          fields: [
            {
              name: 'id',
              type: 'uuid',
              primary: true,
              default: 'uuid',
              index: true,
            },
          ],
        }),
        [],
      );

      expect(model.modelAttributes).toEqual([]);
      expect(model.documentation).toEqual([]);
    });

    it('refuses an index whose name would not fit Postgres', () => {
      const long = 'a'.repeat(60);

      expect(() =>
        generator.generate(
          widget({
            table: long,
            fields: [
              { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
              { name: 'ownerId', type: 'uuid', index: true },
            ],
          }),
          [],
        ),
      ).toThrow('longer than 63 characters');
    });

    it('writes @@unique for a declared combination', () => {
      const model = generator.generate(
        widget({
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'name', type: 'string' },
            { name: 'ownerId', type: 'uuid' },
          ],
          unique: [['name', 'ownerId']],
        }),
        [],
      );

      expect(model.modelAttributes).toContain('@@unique([name, ownerId])');
    });
  });

  describe('soft delete and history', () => {
    it('adds a nullable deletedAt when the entity soft-deletes', () => {
      const model = generator.generate(
        widget({ options: { history: true, softDelete: true } }),
        [],
      );
      const deletedAt = model.fields.find((f) => f.name === 'deletedAt');

      expect(deletedAt?.nullable).toBe(true);
    });

    it('adds no deletedAt otherwise', () => {
      const model = generator.generate(widget(), []);

      expect(model.fields.some((f) => f.name === 'deletedAt')).toBe(false);
    });

    it('generates a history model for a historic entity', () => {
      const entity = widget({ options: { history: true, softDelete: true } });

      expect(generator.generateHistoryModel(entity, [entity])).not.toBeNull();
    });

    it('generates none for an entity without history', () => {
      const entity = widget();

      expect(generator.generateHistoryModel(entity, [entity])).toBeNull();
    });
  });

  describe('enums', () => {
    it('renders each declared enum once, even when two entities share it', () => {
      const a = widget({
        fields: [
          { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'status', type: 'enum', enumName: 'Shared' },
        ],
        enums: [{ name: 'Shared', values: ['A', 'B'] }],
      });
      const b = widget({
        name: 'Gadget',
        table: 'gadgets',
        fields: [
          { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'status', type: 'enum', enumName: 'Shared' },
        ],
        enums: [{ name: 'Shared', values: ['A', 'B'] }],
      });

      const rendered = generator.generateEnums([a, b]);

      expect(rendered.match(/enum Shared/g)).toHaveLength(1);
    });
  });
});
