/**
 * WHY STARTUP ENV VALIDATION RUNS BEFORE ANY MODULE INITIALIZES:
 * Failing at boot when a secret or malformed 32 byte master key is misconfigured prevents
 * partial startup crashes mid-stream or inside a background BullMQ ingestion job.
 * In Feature 1, ADAPTER_MODE defaults to "stub" so developers and CI can boot the full
 * NestJS DI graph completely offline with zero cloud credentials.
 */
import { z } from 'zod';

const base64Key32BytesSchema = z
  .string()
  .min(40)
  .refine(
    (val) => {
      try {
        return Buffer.from(val, 'base64').byteLength === 32;
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid base64-encoded 32-byte key' },
  );

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().max(65535).default(3000),
    ADAPTER_MODE: z.enum(['stub', 'live']).default('stub'),
    AI_PROVIDER_MODE: z.enum(['stub', 'live']).default('stub'),
    CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:8081,ai-companion://'),
    DATABASE_URL: z
      .string()
      .default('postgresql://aicompanion:aicompanion_local_dev@localhost:5432/ai_companion'),
    DATABASE_URL_DIRECT: z
      .string()
      .default('postgresql://aicompanion:aicompanion_local_dev@localhost:5432/ai_companion'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    S3_INTERNAL_ENDPOINT: z.string().default('http://localhost:9000'),
    S3_PUBLIC_ENDPOINT: z.string().default('http://10.0.2.2:9000'),
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().default('ai-companion-private'),
    S3_ACCESS_KEY_ID: z.string().default('minioadmin'),
    S3_SECRET_ACCESS_KEY: z.string().default('minioadmin_local_dev'),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32)
      .default('local_dev_only_better_auth_secret_32_chars_min'),
    BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
    BYOK_MASTER_KEY_VERSION: z.string().min(1).default('v1'),
    BYOK_MASTER_KEY_CURRENT: base64Key32BytesSchema.default(
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    ),
    BYOK_MASTER_KEY_PREVIOUS: z
      .string()
      .optional()
      .refine((val) => !val || Buffer.from(val, 'base64').byteLength === 32, {
        message: 'BYOK_MASTER_KEY_PREVIOUS must be empty or 32-byte base64',
      }),
    OPENAI_API_KEY: z.string().optional(),
    GEMINI_API_KEY: z.string().min(1).optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    EXPO_ACCESS_TOKEN: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    EMAIL_FROM_ADDRESS: z.string().min(3).default('AI Companion <no-reply@aicompanion.local>'),
    MOBILE_DEEP_LINK_SCHEME: z.string().min(1).default('ai-companion'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.ADAPTER_MODE === 'stub') {
      ctx.addIssue({
        code: 'custom',
        path: ['ADAPTER_MODE'],
        message: 'Production deployments cannot run in ADAPTER_MODE=stub',
      });
    }
    if (env.NODE_ENV === 'production' && env.AI_PROVIDER_MODE === 'stub') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER_MODE'],
        message: 'Production deployments cannot run in AI_PROVIDER_MODE=stub',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.BYOK_MASTER_KEY_CURRENT === 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BYOK_MASTER_KEY_CURRENT'],
        message: 'Production requires a non-default BYOK_MASTER_KEY_CURRENT',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.BETTER_AUTH_SECRET === 'local_dev_only_better_auth_secret_32_chars_min'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BETTER_AUTH_SECRET'],
        message: 'Production requires a non-default BETTER_AUTH_SECRET',
      });
    }
    if (env.NODE_ENV === 'production' && env.ADAPTER_MODE === 'live' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'Production requires RESEND_API_KEY for transactional auth emails',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.EMAIL_FROM_ADDRESS.toLowerCase().includes('@aicompanion.local')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM_ADDRESS'],
        message: 'Production requires a verified EMAIL_FROM_ADDRESS domain',
      });
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function validateApiEnv(rawEnv: Record<string, unknown>): ApiEnv {
  return apiEnvSchema.parse(rawEnv);
}
