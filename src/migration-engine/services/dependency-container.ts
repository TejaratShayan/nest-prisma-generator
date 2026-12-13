import * as path from 'node:path';

import { MigrationFileBuilder } from '../builders';
import { CreateMigrationCommand } from '../cli/commands/create-migration.command';
import { DatabaseDiffer, SchemaDiffer } from '../differ';
import { LocalFilesystem, MigrationFilesystem } from '../filesystem';
import { SchemaParser } from '../parser';
import { FileSnapshotRepository, SnapshotRepository } from '../repositories';
import { RollbackGenerator } from '../rollback';
import { createParser, createSqlGenerator } from '../services/engine.factory';
import { MigrationTriggerGenerator } from '../services/trigger-generator';

export function makeCreateMigrationCommand(projectDir = process.cwd(), schema: string, schemasDir = path.join(projectDir, 'tools', 'schemas'), schemaFile = path.join(projectDir,'src','infrastructure','prisma','schema.prisma')) {

const migrationsDir = path.join(projectDir, 'prisma', 'migrations');
const schemaPath = schemaFile;

const filesystem: MigrationFilesystem = new LocalFilesystem(migrationsDir);
const parser: SchemaParser = createParser(schema);
const differ: SchemaDiffer = new DatabaseDiffer();
const snapshotRepo: SnapshotRepository = new FileSnapshotRepository(filesystem);

const sqlGenerator = createSqlGenerator();

const rollbackGenerator = new RollbackGenerator();
const fileBuilder = new MigrationFileBuilder();
const triggerGenerator = new MigrationTriggerGenerator(schemasDir, schema);

return new CreateMigrationCommand(
  parser,
  differ,
  sqlGenerator,
  rollbackGenerator,
  fileBuilder,
  snapshotRepo,
  filesystem,
  triggerGenerator,
  schemaPath,
);

}
