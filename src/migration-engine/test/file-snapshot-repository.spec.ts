import { MigrationFilesystem } from '../filesystem';
import { FileSnapshotRepository } from '../repositories';
import { SchemaSerializer } from '../services/schema-serializer';
import { entity, parseEntities } from './helpers/pipeline';

/**
 * `findLatest()` decides what the NEXT migration is diffed against. Getting it wrong is the worst
 * failure this engine has: an empty baseline makes the generator emit a migration that recreates
 * every table in the database.
 *
 * A hand-written migration folder — one somebody added for SQL the generator cannot express —
 * has no `schema-snapshot.json`, and it sorts last. Reading "the last folder" and giving up when
 * it has no snapshot is exactly how that happens.
 */
describe('FileSnapshotRepository.findLatest', () => {
  const serializer = new SchemaSerializer();

  function filesystem(
    folders: Array<{ dir: string; snapshot?: string }>,
  ): MigrationFilesystem {
    return {
      createMigrationDir: () => {
        throw new Error('not used');
      },
      writeFile: () => undefined,
      readFile: (dir: string, filename: string) => {
        const found = folders.find((f) => f.dir === dir);
        if (!found || filename !== 'schema-snapshot.json') {
          return null;
        }
        return found.snapshot ?? null;
      },
      // The real one sorts by name, and so does this.
      getMigrationDirs: () => folders.map((f) => f.dir).sort(),
    };
  }

  it('answers null when there are no migrations at all', async () => {
    const repo = new FileSnapshotRepository(filesystem([]));

    await expect(repo.findLatest()).resolves.toBeNull();
  });

  it('reads the snapshot of the newest migration', async () => {
    const schema = await parseEntities([entity()]);
    const repo = new FileSnapshotRepository(
      filesystem([
        { dir: '20260101000000_old', snapshot: serializer.serialize(schema) },
      ]),
    );

    const latest = await repo.findLatest();

    expect(latest?.getSchema('gateway')?.getTable('widgets')).toBeDefined();
  });

  it('skips a hand-written folder that carries no snapshot, instead of answering nothing', async () => {
    const schema = await parseEntities([entity()]);
    const repo = new FileSnapshotRepository(
      filesystem([
        {
          dir: '20260101000000_generated',
          snapshot: serializer.serialize(schema),
        },
        // Added by hand for SQL the generator cannot express: a view, a trigger, an extension.
        { dir: '20260202000000_by_hand' },
      ]),
    );

    const latest = await repo.findLatest();

    expect(latest).not.toBeNull();
    expect(latest?.getSchema('gateway')?.getTable('widgets')).toBeDefined();
  });

  it('keeps skipping back through several snapshotless folders', async () => {
    const schema = await parseEntities([entity()]);
    const repo = new FileSnapshotRepository(
      filesystem([
        {
          dir: '20260101000000_generated',
          snapshot: serializer.serialize(schema),
        },
        { dir: '20260202000000_by_hand' },
        { dir: '20260303000000_also_by_hand' },
      ]),
    );

    await expect(repo.findLatest()).resolves.not.toBeNull();
  });

  it('answers null only when NO folder has a snapshot', async () => {
    const repo = new FileSnapshotRepository(
      filesystem([{ dir: '20260101000000_by_hand' }]),
    );

    await expect(repo.findLatest()).resolves.toBeNull();
  });

  it('prefers the newest snapshot when several folders have one', async () => {
    const older = await parseEntities([entity()]);
    const newer = await parseEntities([
      entity({ name: 'Gadget', table: 'gadgets' }),
    ]);
    const repo = new FileSnapshotRepository(
      filesystem([
        { dir: '20260101000000_a', snapshot: serializer.serialize(older) },
        { dir: '20260202000000_b', snapshot: serializer.serialize(newer) },
      ]),
    );

    const latest = await repo.findLatest();

    expect(latest?.getSchema('gateway')?.getTable('gadgets')).toBeDefined();
  });
});
