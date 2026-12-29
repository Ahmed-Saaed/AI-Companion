/**
 * WHY INTEGER MICRODOLLARS AND PRE-FLIGHT RESERVATION HOLDS:
 * 1. Storing managed AI balances in integer microdollars (`1_000_000` = $1.00) avoids
 *    floating-point drift while staying safely below Number.MAX_SAFE_INTEGER (2^53 - 1).
 * 2. CHECK (managed_micro_usd_remaining >= managed_micro_usd_reserved) lets concurrent
 *    requests reserve worst-case LLM cost in a short SELECT ... FOR UPDATE transaction,
 *    run the AI call outside any transaction, and settle exact token cost afterwards
 *    without ever overspending the wholesale starter budget.
 * 3. Partial unique index on (purchase_token_hash, entry_type) prevents duplicate Google
 *    Play credit grants while allowing a matching 'revoke' entry if a purchase is refunded.
 */
import { desc, sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.schema.js';

export const quotaBalances = pgTable(
  'quota_balances',
  {
    ownerUserId: text('owner_user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'restrict' }),
    managedMicroUsdRemaining: bigint('managed_micro_usd_remaining', { mode: 'number' })
      .notNull()
      .default(0),
    managedMicroUsdReserved: bigint('managed_micro_usd_reserved', { mode: 'number' })
      .notNull()
      .default(0),
    managedMicroUsdSpent: bigint('managed_micro_usd_spent', { mode: 'number' })
      .notNull()
      .default(0),
    storageBytesUsed: bigint('storage_bytes_used', { mode: 'number' }).notNull().default(0),
    storageBytesLimit: bigint('storage_bytes_limit', { mode: 'number' })
      .notNull()
      .default(52_428_800),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('quota_balances_remaining_non_neg_chk', sql`${table.managedMicroUsdRemaining} >= 0`),
    check('quota_balances_reserved_non_neg_chk', sql`${table.managedMicroUsdReserved} >= 0`),
    check('quota_balances_spent_non_neg_chk', sql`${table.managedMicroUsdSpent} >= 0`),
    check('quota_balances_storage_used_non_neg_chk', sql`${table.storageBytesUsed} >= 0`),
    check('quota_balances_storage_limit_pos_chk', sql`${table.storageBytesLimit} > 0`),
    check(
      'quota_balances_reservation_headroom_chk',
      sql`${table.managedMicroUsdRemaining} >= ${table.managedMicroUsdReserved}`,
    ),
  ],
);

export const quotaGrants = pgTable(
  'quota_grants',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    entryType: text('entry_type').notNull().default('grant'),
    source: text('source').notNull(),
    productId: text('product_id').notNull(),
    purchaseTokenHash: text('purchase_token_hash'),
    orderId: text('order_id'),
    microUsdDelta: bigint('micro_usd_delta', { mode: 'number' }).notNull(),
    storageBytesDelta: bigint('storage_bytes_delta', { mode: 'number' }).notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('quota_grants_entry_type_chk', sql`${table.entryType} IN ('grant', 'revoke')`),
    check(
      'quota_grants_source_chk',
      sql`${table.source} IN ('paid_starter', 'google_play_bundle')`,
    ),
    uniqueIndex('quota_grants_token_entry_type_uidx')
      .on(table.purchaseTokenHash, table.entryType)
      .where(sql`${table.purchaseTokenHash} IS NOT NULL`),
    index('quota_grants_owner_granted_idx').on(table.ownerUserId, desc(table.grantedAt)),
  ],
);

export const usageLedger = pgTable(
  'usage_ledger',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    operation: text('operation').notNull(),
    quotaMode: text('quota_mode').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    referenceId: uuid('reference_id'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    estimatedMicroUsd: bigint('estimated_micro_usd', { mode: 'number' }).notNull().default(0),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'usage_ledger_operation_chk',
      sql`${table.operation} IN ('embedding', 'chat', 'takeaway', 'flashcard_generation')`,
    ),
    check('usage_ledger_quota_mode_chk', sql`${table.quotaMode} IN ('managed', 'byok')`),
    check('usage_ledger_input_tokens_chk', sql`${table.inputTokens} >= 0`),
    check('usage_ledger_output_tokens_chk', sql`${table.outputTokens} >= 0`),
    check('usage_ledger_estimated_micro_usd_chk', sql`${table.estimatedMicroUsd} >= 0`),
    index('usage_ledger_owner_created_idx').on(table.ownerUserId, desc(table.createdAt)),
  ],
);
