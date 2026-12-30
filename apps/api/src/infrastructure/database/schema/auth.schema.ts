/**
 * WHY BETTER AUTH CORE TABLES LIVE ALONGSIDE USER DOMAIN TABLES:
 * Better Auth v1.x Drizzle adapter requires exact exported keys (`user`, `session`,
 * `account`, `verification`) with default `text` primary keys and camelCase TypeScript
 * property names so zero ID overrides are needed. Domain-specific preferences, encrypted
 * BYOK API keys, and Expo push tokens sit in dedicated tables referencing `user.id`.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('account_user_id_idx').on(table.userId),
    uniqueIndex('account_provider_account_uidx').on(table.providerId, table.accountId),
  ],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

/**
 * WHY 1:1 user_profiles USES ON DELETE RESTRICT:
 * Top-level user-owned parents use ON DELETE RESTRICT so an accidental `DELETE FROM "user"`
 * cannot silently orphan R2 objects or bypass the explicit 24-hour bottom-up deletion worker.
 */
export const userProfiles = pgTable(
  'user_profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'restrict' }),
    preferredLanguage: text('preferred_language').notNull().default('en'),
    activeQuotaMode: text('active_quota_mode').notNull().default('byok'),
    byokConsentAcceptedAt: timestamp('byok_consent_accepted_at', { withTimezone: true }),
    deletingAt: timestamp('deleting_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('user_profiles_preferred_language_chk', sql`${table.preferredLanguage} IN ('en', 'ar')`),
    check(
      'user_profiles_active_quota_mode_chk',
      sql`${table.activeQuotaMode} IN ('managed', 'byok')`,
    ),
  ],
);

/**
 * WHY PARTIAL UNIQUE INDEX ON (owner_user_id, provider) WHERE health_status = 'active':
 * CredentialVaultPort.resolveCredentialForExecution() must resolve at most one active BYOK
 * key per provider without ambiguity, while retaining revoked or invalid rows for audit/UI.
 * The UUIDv7 `id` is pre-generated before AesGcmEnvelopeKeyring.encrypt() because AAD binds
 * `userId:keyId:provider` against cross-row ciphertext swapping.
 */
export const userApiKeys = pgTable(
  'user_api_keys',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    last4: text('last4').notNull(),
    healthStatus: text('health_status').notNull().default('active'),
    personalDailyTokenCap: bigint('personal_daily_token_cap', { mode: 'number' }),
    personalMonthlyTokenCap: bigint('personal_monthly_token_cap', { mode: 'number' }),
    masterKeyVersion: text('master_key_version').notNull(),
    wrappedDekBase64: text('wrapped_dek_base64').notNull(),
    dekWrapIvBase64: text('dek_wrap_iv_base64').notNull(),
    dekWrapAuthTagBase64: text('dek_wrap_auth_tag_base64').notNull(),
    ciphertextBase64: text('ciphertext_base64').notNull(),
    payloadIvBase64: text('payload_iv_base64').notNull(),
    payloadAuthTagBase64: text('payload_auth_tag_base64').notNull(),
    lastValidatedAt: timestamp('last_validated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('user_api_keys_provider_chk', sql`${table.provider} IN ('openai', 'google-gemini')`),
    check(
      'user_api_keys_health_status_chk',
      sql`${table.healthStatus} IN ('active', 'invalid', 'revoked')`,
    ),
    check(
      'user_api_keys_daily_cap_chk',
      sql`${table.personalDailyTokenCap} IS NULL OR ${table.personalDailyTokenCap} >= 0`,
    ),
    check(
      'user_api_keys_monthly_cap_chk',
      sql`${table.personalMonthlyTokenCap} IS NULL OR ${table.personalMonthlyTokenCap} >= 0`,
    ),
    uniqueIndex('user_api_keys_active_owner_provider_uidx')
      .on(table.ownerUserId, table.provider)
      .where(sql`${table.healthStatus} = 'active'`),
  ],
);

/**
 * WHY expo_push_token IS GLOBALLY UNIQUE:
 * A single physical device token can only belong to the currently signed-in account.
 * On shared-device sign-in, upsert uses ON CONFLICT (expo_push_token) DO UPDATE SET
 * owner_user_id = EXCLUDED.owner_user_id so private book/review alerts never leak to
 * the previous user.
 */
export const pushTokens = pgTable(
  'push_tokens',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expoPushToken: text('expo_push_token').notNull().unique(),
    platform: text('platform').notNull(),
    bookNotificationsEnabled: boolean('book_notifications_enabled').notNull().default(true),
    dailyReminderEnabled: boolean('daily_reminder_enabled').notNull().default(false),
    dailyReminderHourUtc: smallint('daily_reminder_hour_utc'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('push_tokens_platform_chk', sql`${table.platform} IN ('android', 'ios')`),
    check(
      'push_tokens_reminder_hour_chk',
      sql`${table.dailyReminderHourUtc} IS NULL OR (${table.dailyReminderHourUtc} BETWEEN 0 AND 23)`,
    ),
    check(
      'push_tokens_reminder_enabled_requires_hour_chk',
      sql`${table.dailyReminderEnabled} = false OR ${table.dailyReminderHourUtc} IS NOT NULL`,
    ),
    index('push_tokens_owner_user_id_idx').on(table.ownerUserId),
  ],
);
