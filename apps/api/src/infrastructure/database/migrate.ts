/**
 * WHY MIGRATIONS USE DATABASE_URL_DIRECT + A POSTGRES ADVISORY LOCK:
 * 1. Neon PgBouncer transaction pooling cannot hold session-level DDL locks or
 *    pg_advisory_lock reliably, so migrations connect directly via DATABASE_URL_DIRECT.
 * 2. Acquiring a fixed 64-bit advisory lock ensures parallel Railway deploy hooks
 *    or CI workers serialize cleanly instead of racing on CREATE TABLE / CREATE INDEX.
 * 3. Exporting runMigrations() lets integration tests run the exact same migrator
 *    pipeline against an isolated database.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

const MIGRATION_ADVISORY_LOCK_KEY = 918_273_645;

export function getMigrationsFolderPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../../drizzle');
}

export async function runMigrations(connectionString: string): Promise<void> {
  const pool = new Pool({
    connectionString,
    max: 1,
  });

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    lockAcquired = true;

    const db = drizzle(client);
    await migrate(db, {
      migrationsFolder: getMigrationsFolderPath(),
    });
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
      } catch {
        // Connection teardown releases session advisory locks automatically.
      }
    }
    client.release();
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const connectionString =
    process.env['DATABASE_URL_DIRECT'] ??
    process.env['DATABASE_URL'] ??
    'postgresql://aicompanion:aicompanion_local_dev@localhost:5432/ai_companion';

  runMigrations(connectionString)
    .then(() => {
      process.stdout.write('Database migrations applied successfully.\n');
    })
    .catch((err: unknown) => {
      console.error('Database migration failed:', err);
      process.exitCode = 1;
    });
}
