import { MigrationFileBuilder } from '../../builders';
import { SchemaDiffer } from '../../differ';
import { EMPTY_SCHEMA } from '../../domain/models';
import { MigrationOperation } from '../../domain/operations';
import { MigrationFilesystem } from '../../filesystem';
import { PostgresSqlGenerator } from '../../generators';
import { SchemaParser } from '../../parser';
import { SnapshotRepository } from '../../repositories';
import { RollbackGenerator } from '../../rollback';
import { MigrationTriggerGenerator } from '../../services/trigger-generator';

export class CreateMigrationCommand {
  constructor(
    private readonly parser: SchemaParser,
    private readonly differ: SchemaDiffer,
    private readonly sqlGenerator: PostgresSqlGenerator,
    private readonly rollbackGenerator: RollbackGenerator,
    private readonly fileBuilder: MigrationFileBuilder,
    private readonly snapshotRepo: SnapshotRepository,
    private readonly filesystem: MigrationFilesystem,
    private readonly triggerGenerator: MigrationTriggerGenerator,
    private readonly schemaPath: string,
  ) {}

  async execute(
    name?: string,
  ): Promise<{ hasChanges: boolean; migrationDir?: string }> {
    const migrationName = name ?? `auto_${Date.now()}`;

    const newIr = await this.parser.parse(this.schemaPath);
    const oldIr = (await this.snapshotRepo.findLatest()) ?? EMPTY_SCHEMA;

    const operations = this.differ.diff(oldIr, newIr);

    if (operations.length === 0) {
      console.log('No schema changes detected.');
      return { hasChanges: false };
    }

    const changedTables = this.extractChangedTables(operations);

    const upSql = this.sqlGenerator.generateUp(operations);

    const triggerOutput = this.triggerGenerator.generate(changedTables);

    const triggerSection = triggerOutput.upSql
      ? `\n\n${triggerOutput.upSql}`
      : '';

    const fullUpSql = upSql + triggerSection;

    const rollbackOps = this.rollbackGenerator.reverse(operations);
    const rollbackSchemaSql = this.sqlGenerator.generateDown(rollbackOps);

    const triggerRollback =
      triggerOutput.rollbackSql && changedTables.length > 0
        ? `\n${triggerOutput.rollbackSql}`
        : '';

    const fullRollbackSql = [rollbackSchemaSql, triggerRollback]
      .filter(Boolean)
      .join('\n');

    const migrationContent = this.fileBuilder.build(fullUpSql, fullRollbackSql);

    const migrationDir = this.filesystem.createMigrationDir(migrationName);
    this.filesystem.writeFile(migrationDir, 'migration.sql', migrationContent);

    if (triggerOutput.upSql) {
      this.filesystem.writeFile(
        migrationDir,
        'triggers.sql',
        triggerOutput.upSql,
      );
    }

    await this.snapshotRepo.save(migrationDir, newIr);

    console.log(
      `Migration created: ${migrationDir.split(/[\\/]/).pop()}/ (${operations.length} ops, ${changedTables.length ? 'triggers' : 'no triggers'})`,
    );

    return { hasChanges: true, migrationDir };
  }

  private extractChangedTables(operations: MigrationOperation[]): string[] {
    const tables = new Set<string>();

    for (const op of operations) {
      const anyOp = op as any;
      const table = anyOp.tableName ?? anyOp.table?.name;
      if (table) {
        tables.add(table);
      }
    }

    return [...tables];
  }
}
