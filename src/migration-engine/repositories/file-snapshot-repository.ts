import { DatabaseSchema } from '../domain/models';
import { MigrationFilesystem } from '../filesystem';
import { SchemaSerializer } from '../services/schema-serializer';

const SNAPSHOT_FILENAME = 'schema-snapshot.json';

export interface SnapshotRepository {
  findLatest(): Promise<DatabaseSchema | null>;

  save(migrationDir: string, schema: DatabaseSchema): Promise<void>;
}

export class FileSnapshotRepository implements SnapshotRepository {
  constructor(
    private readonly filesystem: MigrationFilesystem,
    private readonly serializer: SchemaSerializer = new SchemaSerializer(),
  ) {}

  /**
   * The newest snapshot there is — searching BACKWARDS, not just reading the last folder.
   *
   * A migration folder added by hand, for SQL the generator cannot express, has no snapshot. If
   * that folder ended the search the next migration would be diffed against an empty schema and
   * would try to recreate every table in the database. Skipping it instead keeps the chain intact.
   */
  async findLatest(): Promise<DatabaseSchema | null> {
    const dirs = this.filesystem.getMigrationDirs();

    for (let index = dirs.length - 1; index >= 0; index--) {
      const content = this.filesystem.readFile(dirs[index], SNAPSHOT_FILENAME);
      if (content) {
        return this.serializer.deserialize(content);
      }
    }

    return null;
  }

  async save(migrationDir: string, schema: DatabaseSchema): Promise<void> {
    const content = this.serializer.serialize(schema);
    this.filesystem.writeFile(migrationDir, SNAPSHOT_FILENAME, content);
  }
}
