/**
 * WHY ONE BARREL EXPORTS ALL 25 TABLES:
 * Passing `* as schema` into drizzle(pool, { schema }) and drizzle-kit gives every
 * repository typed relational queries and keeps Better Auth's drizzleAdapter aligned
 * with the exact `user`, `session`, `account`, and `verification` table keys.
 */
export * from './auth.schema.js';
export * from './spaces.schema.js';
export * from './documents.schema.js';
export * from './chat.schema.js';
export * from './memory.schema.js';
export * from './billing.schema.js';
export * from './jobs.schema.js';
