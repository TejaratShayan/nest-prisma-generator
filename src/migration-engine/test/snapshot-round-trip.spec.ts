import { EntitySchema } from '../../types';
import { SchemaSerializer } from '../services/schema-serializer';
import { diff, entity, parseEntities } from './helpers/pipeline';

/**
 * A snapshot is what the NEXT migration diffs against. Anything the serializer drops on the way to
 * disk therefore looks like a change the next time, and the engine writes a migration that
 * recreates it — every time, for ever.
 *
 * The test is always the same: parse, serialize, deserialize, diff against what was parsed, and
 * expect NOTHING. If a schema feature cannot survive that trip it must not be supported at all.
 */
describe('schema snapshot round trip', () => {
  const serializer = new SchemaSerializer();

  async function survivesRoundTrip(entities: EntitySchema[]) {
    const parsed = await parseEntities(entities);
    const restored = serializer.deserialize(serializer.serialize(parsed));
    return diff(restored, parsed);
  }

  it.each([
    ['a plain table', [entity()]],
    [
      'a nullable column',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'note', type: 'string' as const, nullable: true },
          ],
        }),
      ],
    ],
    [
      'a column with a default',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'active', type: 'boolean' as const, default: false },
          ],
        }),
      ],
    ],
    [
      'a unique column',
      [
        entity({
          fields: entity().fields.map((f) =>
            f.name === 'name' ? { ...f, unique: true } : f,
          ),
        }),
      ],
    ],
    [
      'a composite unique',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'ownerId', type: 'uuid' as const },
          ],
          unique: [['name', 'ownerId']],
        }),
      ],
    ],
    [
      'an index',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'ownerId', type: 'uuid' as const, index: true },
          ],
        }),
      ],
    ],
    [
      'a partial unique index',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'ownerId', type: 'uuid' as const },
          ],
          uniqueWhere: [{ fields: ['ownerId'], where: '"deletedAt" IS NULL' }],
          options: { history: false, softDelete: true },
        }),
      ],
    ],
    [
      'an enum column',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'status', type: 'enum' as const, enumName: 'WidgetStatus' },
          ],
          enums: [{ name: 'WidgetStatus', values: ['DRAFT', 'READY'] }],
        }),
      ],
    ],
    [
      'history and soft delete',
      [entity({ options: { history: true, softDelete: true } })],
    ],
    [
      'a bigint column',
      [
        entity({
          fields: [
            ...entity().fields,
            { name: 'amount', type: 'bigint' as const, nullable: true },
          ],
        }),
      ],
    ],
  ] as Array<[string, EntitySchema[]]>)(
    '%s survives it with no operations',
    async (_name, entities) => {
      await expect(survivesRoundTrip(entities)).resolves.toEqual([]);
    },
  );

  it('survives a schema with several tables and a relation', async () => {
    // Prisma refuses a relation that only one side declares, so the inverse is part of the case.
    const owner = entity({
      name: 'Owner',
      table: 'owners',
      relations: [
        {
          name: 'widgets',
          type: 'one-to-many',
          target: 'Widget',
          mappedBy: 'owner',
        },
      ],
    });
    const widget = entity({
      fields: [...entity().fields, { name: 'ownerId', type: 'uuid' as const }],
      relations: [
        {
          name: 'owner',
          type: 'many-to-one',
          target: 'Owner',
          foreignKey: 'ownerId',
          onDelete: 'Restrict',
          onUpdate: 'Cascade',
        },
      ],
    });

    await expect(survivesRoundTrip([owner, widget])).resolves.toEqual([]);
  });

  it('is stable: serializing the restored schema gives the same text', async () => {
    const parsed = await parseEntities([
      entity({
        fields: [
          ...entity().fields,
          { name: 'ownerId', type: 'uuid' as const, index: true },
        ],
      }),
    ]);

    const once = serializer.serialize(parsed);
    const twice = serializer.serialize(serializer.deserialize(once));

    expect(twice).toBe(once);
  });
});
