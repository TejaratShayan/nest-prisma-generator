import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

import { findSeederClass } from './seeder-class';

export interface SeederRunnerClient { $connect(): Promise<void>; $disconnect(): Promise<void>; $executeRawUnsafe(sql:string,...args:any[]):Promise<number>; $queryRawUnsafe<T>(sql:string,...args:any[]):Promise<T>; }

/** Creates `"${schema}"._prisma_seeders`, the record of applied seeders, when it does not exist yet. */
async function ensureTrackingTable(prisma: SeederRunnerClient, schema: string): Promise<void> {
  await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "${schema}"._prisma_seeders
      (
          "id"
          UUID
          PRIMARY
          KEY
          DEFAULT
          gen_random_uuid
      (
      ),
          "checksum" VARCHAR
      (
          64
      ) NOT NULL,
          "seeder_name" VARCHAR
      (
          255
      ) NOT NULL UNIQUE,
          "started_at" TIMESTAMPTZ DEFAULT now
      (
      ),
          "finished_at" TIMESTAMPTZ,
          "applied_steps_count" INTEGER NOT NULL DEFAULT 0,
          "logs" TEXT
          )
  `);
}

/** SHA-256 of a seed file, stored with the run so a later edit of an applied seeder is visible. */
function computeChecksum(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * `npm run seeder` — runs every seeder in `prisma/seeder` that is not yet recorded in
 * `"${schema}"._prisma_seeders`, oldest folder first. `npm run seeder -- <Name>` runs only the named ones.
 *
 * A seeder that fails (no `*Seeder` class, an error inside it, a failed bookkeeping query) is
 * reported as `[fail]`, the rest still run, and the process then exits with code 1 so a deploy
 * (`docker-entrypoint.sh`, `set -e`) stops instead of carrying on with half the data.
 *
 * @example
 * // DB_URI=postgresql://user:pass@localhost:5432/gateway npm run seeder
 * // [run] 20260815110608_GatewayAuthConfig
 * // [done] 20260815110608_GatewayAuthConfig
 */
export async function runSeeders(prisma: SeederRunnerClient, seedersDir: string, schema: string, requested: string[] = []): Promise<void> {
  if (typeof schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid schema');
  await prisma.$connect();
  const failed: string[] = [];

  try {
    await ensureTrackingTable(prisma, schema);
    await prisma.$executeRawUnsafe(`SET search_path TO "${schema}"`);

    let entries: string[];
    try {
      entries = readdirSync(seedersDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    } catch (error) {
      // Only a missing folder means "nothing to seed"; any other read error is real.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
      console.error(
        'no seeders found. create one with: npm run seeder:create MySeeder',
      );
      return;
    }

    if (entries.length === 0) {
      console.log('no seeders found.');
      return;
    }

    // only the seeders passed as CLI args, when there are any
    const targetNames = requested.length > 0 ? requested : entries;

    for (const name of targetNames) {
      // a full folder name from prisma/seeder, or the name after the timestamp
      const resolvedEntry =
        entries.find((e) => e === name) ??
        entries.find((e) => e.endsWith(`_${name}`));

      if (!resolvedEntry) {
        console.error(`[fail] seeder not found: ${name}`);
        failed.push(name);
        continue;
      }

      const seedFilePath = resolve(seedersDir, resolvedEntry, 'seed.ts');

      try {
        const alreadyApplied = await prisma.$queryRawUnsafe<unknown[]>(
          `SELECT 1
           FROM "${schema}"._prisma_seeders
           WHERE "seeder_name" = $1 LIMIT 1`,
          resolvedEntry,
        );

        if (alreadyApplied.length > 0) {
          console.log(`[skip] ${resolvedEntry} (already applied)`);
          continue;
        }

        console.log(`[run] ${resolvedEntry}`);
        const startedAt = new Date();
        const mod = (await import(pathToFileURL(seedFilePath).href)) as Record<
          string,
          unknown
        >;
        const SeederClass = findSeederClass(mod);
        await new SeederClass().seed();
        const finishedAt = new Date();

        const checksum = computeChecksum(readFileSync(seedFilePath, 'utf-8'));

        await prisma.$executeRawUnsafe(
          `INSERT INTO "${schema}"._prisma_seeders ("checksum", "seeder_name", "started_at", "finished_at",
                                                "applied_steps_count", "logs")
           VALUES ($1, $2, $3, $4, 1, NULL)`,
          checksum,
          resolvedEntry,
          startedAt,
          finishedAt,
        );

        console.log(`[done] ${resolvedEntry}`);
      } catch (error) {
        console.error(`[fail] ${resolvedEntry}`, error);
        failed.push(resolvedEntry);
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (failed.length > 0) {
    console.error(`${failed.length} seeder(s) failed: ${failed.join(', ')}`);
    throw new Error('Seeder(s) failed: ' + failed.join(', '));
  }
}
