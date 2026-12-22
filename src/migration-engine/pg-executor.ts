import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { Client } from 'pg';
import { v4 as uuidv4 } from 'uuid';

function checkedSchema(schema: string) { if (typeof schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid schema'); return schema; }

function checksumOf(sql: string): string {
  return createHash('sha256').update(sql).digest('hex');
}

async function connect(client: Client, schema: string) {
  const SCHEMA = checkedSchema(schema);
  await client.connect();
  await client.query(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
  await client.query(`SET search_path TO "${SCHEMA}"`);
}

export async function executeSqlFile(
  filePath: string,
  connectionString: string,
  schema: string,
) {
  const sql = fs.readFileSync(filePath, 'utf8').trim();
  if (!sql) return;

  const client = new Client({ connectionString });
  try {
    await connect(client, schema);
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export async function applyMigrations(projectDir: string, dbUri: string, schema: string) {
  const migrationsDir = path.join(projectDir, 'prisma', 'migrations');
  if (!fs.existsSync(migrationsDir)) return;

  const client = new Client({ connectionString: dbUri });

  try {
    await connect(client, schema);
    await client.query(`
        CREATE TABLE IF NOT EXISTS _prisma_migrations
        (
            id
            VARCHAR
        (
            36
        ) PRIMARY KEY,
            checksum VARCHAR
        (
            64
        ) NOT NULL,
            migration_name VARCHAR
        (
            255
        ) NOT NULL,
            started_at TIMESTAMP DEFAULT now
        (
        ),
            finished_at TIMESTAMP,
            applied_steps_count INTEGER DEFAULT 0,
            logs TEXT
            );
    `);

    const { rows: applied } = await client.query(
      'SELECT migration_name, checksum FROM _prisma_migrations',
    );
    const appliedChecksums = new Map<string, string>(
      applied.map((r: any) => [r.migration_name, r.checksum]),
    );

    const dirs = fs
      .readdirSync(migrationsDir)
      .filter((d) => fs.statSync(path.join(migrationsDir, d)).isDirectory())
      .sort();

    for (const dir of dirs) {
      const sqlFile = path.join(migrationsDir, dir, 'migration.sql');

      // A folder without a migration.sql is not a migration — someone's notes, a stray directory.
      // Reading it would throw and stop every migration after it.
      if (!fs.existsSync(sqlFile)) {
        console.warn(`  skipped (no migration.sql): ${dir}`);
        continue;
      }

      const sql = fs.readFileSync(sqlFile, 'utf8').trim();

      // Hash the text with line endings NORMALISED. A checkout with `core.autocrlf` turns every
      // LF into CRLF, which changes the bytes without changing a single statement — comparing raw
      // bytes reported every older migration as edited on Windows.
      const checksum = checksumOf(sql.replace(/\r\n/g, '\n'));
      // What runs before this change stored: the raw text, whatever its line endings were.
      const legacyChecksum = checksumOf(sql);

      const appliedChecksum = appliedChecksums.get(dir);
      if (appliedChecksum !== undefined) {
        // Same content, stored in the old form: bring the row forward and carry on.
        if (
          appliedChecksum !== checksum &&
          appliedChecksum === legacyChecksum
        ) {
          await client.query(
            'UPDATE _prisma_migrations SET checksum = $1 WHERE migration_name = $2',
            [checksum, dir],
          );
          continue;
        }

        // The checksum was always stored and never read, so a migration could be edited after it
        // ran and nothing would say so — the database and the file silently disagreeing.
        if (appliedChecksum !== checksum) {
          if (process.env.GATEWAY_MIGRATE_ACCEPT_EDITED === '1') {
            await client.query(
              'UPDATE _prisma_migrations SET checksum = $1 WHERE migration_name = $2',
              [checksum, dir],
            );
            console.warn(`  checksum re-stamped for edited migration: ${dir}`);
          } else {
            throw new Error(
              `Migration ${dir} was edited after it was applied: the file no longer matches what ran against this database. ` +
                `Restore it, or add a new migration with the change. ` +
                `If the edit is deliberate and the database already reflects it, re-run with GATEWAY_MIGRATE_ACCEPT_EDITED=1.`,
            );
          }
        }
        continue;
      }

      if (!sql) continue;

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
           VALUES ($1, $2, $3, now(), now(), 1)`,
          [uuidv4(), checksum, dir],
        );
        await client.query('COMMIT');
        console.log(`  migration applied: ${dir}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client.end();
  }
}
