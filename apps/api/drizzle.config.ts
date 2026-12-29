/**
 * WHY THIS DRIZZLE-KIT CONFIG USES DIRECT DATABASE URL AND MODULAR SCHEMA INDEX:
 * drizzle-kit introspects all 25 tables exported from src/infrastructure/database/schema/index.ts
 * and writes versioned SQL migrations into apps/api/drizzle/. Using DATABASE_URL_DIRECT
 * (with fallback to DATABASE_URL) avoids Neon PgBouncer transaction-pooling DDL lock issues.
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/infrastructure/database/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
  dbCredentials: {
    url:
      process.env['DATABASE_URL_DIRECT'] ??
      process.env['DATABASE_URL'] ??
      'postgresql://aicompanion:aicompanion_local_dev@localhost:5432/ai_companion',
  },
});
