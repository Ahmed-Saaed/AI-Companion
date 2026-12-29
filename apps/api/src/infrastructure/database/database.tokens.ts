/**
 * WHY SYMBOL TOKENS FOR DRIZZLE AND PG POOL:
 * Symbol.for() tokens keep runtime DI bindings explicit across ESM compilation and
 * NestJS testing overrides while allowing repositories to inject DRIZZLE_DB directly.
 */
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { NodePgDatabase, NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import type * as schema from './schema/index.js';

export const DRIZZLE_DB = Symbol.for('ai-companion.database.drizzle');
export const PG_POOL = Symbol.for('ai-companion.database.pg-pool');

export type AppDatabaseSchema = typeof schema;
export type AppDatabase = NodePgDatabase<AppDatabaseSchema>;
export type AppTransaction = PgTransaction<
  NodePgQueryResultHKT,
  AppDatabaseSchema,
  ExtractTablesWithRelations<AppDatabaseSchema>
>;
