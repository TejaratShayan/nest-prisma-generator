import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '..');
const TSX_CLI = require.resolve('tsx/cli');
const GENERATOR_CLI = path.join(REPO_ROOT, 'src', 'cli.ts');
const MIGRATION_CLI = path.join(REPO_ROOT, 'src', 'migration-engine', 'cli', 'index.ts');

function runTsCli(
  script: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) {
  return spawnSync(process.execPath, [TSX_CLI, script, ...args], {
    cwd: opts.cwd ?? REPO_ROOT,
    env: { ...process.env, ...opts.env },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

describe('CLI integration (cross-platform)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'npg-cli-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('nest-prisma-generator (src/cli.ts)', () => {
    it('exits with code 1 and prints usage when required arguments are missing', () => {
      const res = runTsCli(GENERATOR_CLI, []);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('Usage: nest-prisma-generator');
    });

    it('generates schema.prisma and exits 0 for valid entity schemas', () => {
      const schemasDir = path.join(tmpDir, 'schemas');
      fs.mkdirSync(schemasDir, { recursive: true });
      fs.writeFileSync(
        path.join(schemasDir, 'widget.json'),
        JSON.stringify({
          name: 'Widget',
          table: 'widgets',
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'title', type: 'string', index: true },
          ],
          options: { history: true },
        }),
      );

      const output = path.join(tmpDir, 'out', 'schema.prisma');
      const res = runTsCli(GENERATOR_CLI, [schemasDir, output, 'cli_schema']);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Generated ');

      const prisma = fs.readFileSync(output, 'utf8');
      expect(prisma).toContain('model Widget {');
      expect(prisma).toContain('model WidgetHistory {');
      expect(prisma).toContain('@@schema("cli_schema")');
    });

    it('exits with code 1 when schemas directory has no entities', () => {
      const emptyDir = path.join(tmpDir, 'empty');
      fs.mkdirSync(emptyDir, { recursive: true });
      const res = runTsCli(GENERATOR_CLI, [
        emptyDir,
        path.join(tmpDir, 'schema.prisma'),
        'cli_schema',
      ]);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('No entity descriptors found');
    });
  });

  describe('nest-create-migration (src/migration-engine/cli/index.ts)', () => {
    it('exits with code 1 when NEST_INFRA_DB_SCHEMA is missing', () => {
      const env = { ...process.env };
      delete env.NEST_INFRA_DB_SCHEMA;
      const res = spawnSync(process.execPath, [TSX_CLI, MIGRATION_CLI, 'create-migration'], {
        cwd: tmpDir,
        env,
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('NEST_INFRA_DB_SCHEMA is required');
    });

    it('exits with code 1 on unknown command', () => {
      const res = runTsCli(MIGRATION_CLI, ['bogus-cmd'], {
        cwd: tmpDir,
        env: { NEST_INFRA_DB_SCHEMA: 'cli_schema' },
      });
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('Unknown command: bogus-cmd');
    });

    it('creates an initial migration and reports no changes on a second run', () => {
      const schemasDir = path.join(tmpDir, 'tools', 'schemas');
      const prismaFile = path.join(tmpDir, 'src', 'infrastructure', 'prisma', 'schema.prisma');
      fs.mkdirSync(schemasDir, { recursive: true });
      fs.writeFileSync(
        path.join(schemasDir, 'invoice.json'),
        JSON.stringify({
          name: 'Invoice',
          table: 'invoices',
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'version', type: 'int' },
            { name: 'amount', type: 'bigint' },
          ],
          options: { history: true },
        }),
      );

      const genRes = runTsCli(GENERATOR_CLI, [schemasDir, prismaFile, 'cli_schema']);
      expect(genRes.status).toBe(0);

      const mig1 = runTsCli(MIGRATION_CLI, ['create-migration', 'init_invoices'], {
        cwd: tmpDir,
        env: { NEST_INFRA_DB_SCHEMA: 'cli_schema' },
      });
      expect(mig1.status).toBe(0);
      expect(mig1.stdout).toContain('Migration created:');

      const migrationsRoot = path.join(tmpDir, 'prisma', 'migrations');
      const dirs = fs.readdirSync(migrationsRoot);
      expect(dirs).toHaveLength(1);
      expect(dirs[0]).toMatch(/^\d{14}_init_invoices$/);

      const sql = fs.readFileSync(path.join(migrationsRoot, dirs[0], 'migration.sql'), 'utf8');
      expect(sql).toContain('CREATE TABLE "cli_schema"."invoices"');
      expect(sql).toContain('CREATE TABLE "cli_schema"."invoices_histories"');
      expect(fs.existsSync(path.join(migrationsRoot, dirs[0], 'schema-snapshot.json'))).toBe(true);
      expect(fs.existsSync(path.join(migrationsRoot, dirs[0], 'triggers.sql'))).toBe(true);

      // Second run with unchanged schema detects no changes
      const mig2 = runTsCli(MIGRATION_CLI, ['create-migration', 'noop'], {
        cwd: tmpDir,
        env: { NEST_INFRA_DB_SCHEMA: 'cli_schema' },
      });
      expect(mig2.status).toBe(0);
      expect(mig2.stdout).toContain('No schema changes detected.');
      expect(fs.readdirSync(migrationsRoot)).toHaveLength(1);
    });
  });
});
