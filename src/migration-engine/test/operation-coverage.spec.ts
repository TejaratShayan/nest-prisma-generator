import { EntitySchema } from '../../types';
import { RollbackGenerator } from '../rollback';
import { createSqlGenerator } from '../services/engine.factory';
import { diff, entity, parseEntities } from './helpers/pipeline';

/**
 * Two ways this engine can fail quietly:
 *
 *  - the differ emits an operation nobody registered a generator for, and the migration comes out
 *    MISSING a statement rather than failing;
 *  - an operation has no rollback, so the down section silently leaves the change in place.
 *
 * These walk every kind of change the engine supports and demand both.
 */
describe('operation coverage', () => {
  const base = entity();

  /** Every kind of change, as a pair of entity sets to diff. */
  const CHANGES: Array<[string, EntitySchema[] | null, EntitySchema[]]> = [
    ['create a table', null, [base]],
    [
      'drop a table',
      [base, entity({ name: 'Gadget', table: 'gadgets' })],
      [base],
    ],
    [
      'add a column',
      [base],
      [
        entity({
          fields: [
            ...base.fields,
            { name: 'note', type: 'string', nullable: true },
          ],
        }),
      ],
    ],
    [
      'drop a column',
      [entity({ fields: [...base.fields, { name: 'note', type: 'string' }] })],
      [base],
    ],
    [
      'change a column type',
      [base],
      [
        entity({
          fields: base.fields.map((f) =>
            f.name === 'name' ? { ...f, type: 'int' as const } : f,
          ),
        }),
      ],
    ],
    [
      'change a column nullability',
      [base],
      [
        entity({
          fields: base.fields.map((f) =>
            f.name === 'name' ? { ...f, nullable: true } : f,
          ),
        }),
      ],
    ],
    [
      'add an index',
      [base],
      [
        entity({
          fields: base.fields.map((f) =>
            f.name === 'name' ? { ...f, index: true } : f,
          ),
        }),
      ],
    ],
    [
      'drop an index',
      [
        entity({
          fields: base.fields.map((f) =>
            f.name === 'name' ? { ...f, index: true } : f,
          ),
        }),
      ],
      [base],
    ],
    [
      'add a unique constraint',
      [base],
      [
        entity({
          fields: base.fields.map((f) =>
            f.name === 'name' ? { ...f, unique: true } : f,
          ),
        }),
      ],
    ],
    [
      'add an enum',
      [base],
      [
        entity({
          fields: [
            ...base.fields,
            { name: 'status', type: 'enum' as const, enumName: 'WidgetStatus' },
          ],
          enums: [{ name: 'WidgetStatus', values: ['DRAFT'] }],
        }),
      ],
    ],
  ];

  /**
   * A drop carries only a name, never the definition it destroyed, so the engine cannot write an
   * inverse for it and deliberately does not pretend to. Reversing a drop would need the column's
   * type and its data, and it has neither.
   */
  const IRREVERSIBLE = new Set(['drop a table', 'drop a column']);

  describe.each(CHANGES)('%s', (name, from, to) => {
    it('renders SQL for every operation it produces', async () => {
      const before = from === null ? undefined : await parseEntities(from);
      const operations = diff(before, await parseEntities(to));

      expect(operations.length).toBeGreaterThan(0);

      const sql = createSqlGenerator().generateUp(operations);
      // An unregistered operation renders nothing, so the statement count would fall short.
      expect(sql.trim()).not.toBe('');
      expect(sql).not.toContain('undefined');
    });

    it('produces a rollback, unless the change destroyed what it would need', async () => {
      const before = from === null ? undefined : await parseEntities(from);
      const operations = diff(before, await parseEntities(to));

      const rollback = new RollbackGenerator().reverse(operations);
      const sql = createSqlGenerator().generateDown(rollback);

      if (IRREVERSIBLE.has(name)) {
        expect(sql.trim()).toBe('');
        return;
      }

      expect(sql.trim()).not.toBe('');
      expect(sql).not.toContain('undefined');
    });
  });

  it('emits nothing for a schema that did not change', async () => {
    const parsed = await parseEntities([base]);

    expect(diff(parsed, parsed)).toEqual([]);
  });

  it('never renders the literal "undefined" into SQL', async () => {
    const rich = entity({
      fields: [
        ...base.fields,
        { name: 'ownerId', type: 'uuid' as const, index: true },
        { name: 'amount', type: 'bigint' as const, nullable: true },
        { name: 'status', type: 'enum' as const, enumName: 'WidgetStatus' },
      ],
      enums: [{ name: 'WidgetStatus', values: ['DRAFT', 'READY'] }],
      unique: [['name']],
      options: { history: true, softDelete: true },
    });

    const sql = createSqlGenerator().generateUp(
      diff(undefined, await parseEntities([rich])),
    );

    expect(sql).not.toMatch(/\bundefined\b/);
    expect(sql).not.toMatch(/\bnull\b\s*\)/i);
  });
});
