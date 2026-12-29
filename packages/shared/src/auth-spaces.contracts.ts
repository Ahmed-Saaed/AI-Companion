/**
 * WHY FEATURE 5 CONTRACTS LIVE IN packages/shared (Spec 0004, AC-1):
 * The profile and private space endpoints are consumed twice: apps/api validates requests and
 * shapes responses with these Zod schemas, and apps/mobile parses the same responses through
 * RTK Query and disables forms with the same limits. One definition means the server and the
 * phone can never disagree about a name ceiling, a legal embedding pair, or a cursor shape.
 *
 * WHY THE CURSOR IS ONLY A SHAPE HERE:
 * The cursor is an opaque base64url string to every client. Encoding it needs Buffer, which
 * React Native does not have, so the codec lives server side in
 * apps/api/src/modules/spaces/space-cursor.ts and this module only declares the decoded shape
 * it must satisfy.
 */
import { z } from 'zod';
import {
  ACCOUNT_QUOTA_MODES,
  AI_PROVIDERS,
  EMBEDDING_MODELS,
  SUPPORTED_UI_LANGUAGES,
  SYSTEM_LIMITS,
  type AiProviderId,
  type EmbeddingModelId,
} from './domain.js';

/**
 * WHY A CLOSED ALLOW LIST INSTEAD OF "ANY PROVIDER WITH ANY MODEL":
 * A space stores one vector space. Mixing OpenAI text-embedding-3-small and Google
 * gemini-embedding-001 vectors inside one space produces meaningless cosine similarity, so
 * only these two pairs are ever accepted, and the same rule is mirrored by a PostgreSQL CHECK.
 */
export const VALID_EMBEDDING_MODEL_PAIRS = [
  { provider: 'openai', model: 'text-embedding-3-small' },
  { provider: 'google-gemini', model: 'gemini-embedding-001' },
] as const satisfies readonly { readonly provider: AiProviderId; readonly model: EmbeddingModelId }[];

export type ValidEmbeddingModelPair = (typeof VALID_EMBEDDING_MODEL_PAIRS)[number];

export function isValidEmbeddingModelPair(
  provider: AiProviderId,
  model: EmbeddingModelId,
): boolean {
  return VALID_EMBEDDING_MODEL_PAIRS.some(
    (pair) => pair.provider === provider && pair.model === model,
  );
}

export const SPACE_REINDEX_STATUSES = ['idle', 'reindexing', 'failed'] as const;
export type SpaceReindexStatus = (typeof SPACE_REINDEX_STATUSES)[number];

export const SPACE_LIST_STATUSES = ['active', 'archived'] as const;
export type SpaceListStatus = (typeof SPACE_LIST_STATUSES)[number];

export const spaceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(SYSTEM_LIMITS.maxSpaceNameLength);

/**
 * WHY WHITESPACE DESCRIPTION BECOMES null:
 * An empty description field submitted from a phone arrives as "" or "   ". Storing that
 * makes every later read render a blank line instead of the card's single line layout, so the
 * boundary normalizes blank to null once, in one place.
 */
export const spaceDescriptionInputSchema = z
  .string()
  .trim()
  .max(SYSTEM_LIMITS.maxSpaceDescriptionLength)
  .nullable()
  .transform((value) => (value === null || value.length === 0 ? null : value));

export const spaceDtoSchema = z.object({
  id: z.string().uuid(),
  name: spaceNameSchema,
  description: z.string().max(SYSTEM_LIMITS.maxSpaceDescriptionLength).nullable(),
  embeddingProvider: z.enum(AI_PROVIDERS),
  embeddingModel: z.enum(EMBEDDING_MODELS),
  reindexStatus: z.enum(SPACE_REINDEX_STATUSES),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SpaceDto = z.infer<typeof spaceDtoSchema>;

export const createSpaceBodySchema = z
  .object({
    name: spaceNameSchema,
    description: spaceDescriptionInputSchema.optional(),
    embeddingProvider: z.enum(AI_PROVIDERS).optional(),
    embeddingModel: z.enum(EMBEDDING_MODELS).optional(),
  })
  .superRefine((value, ctx) => {
    const provider = value.embeddingProvider;
    const model = value.embeddingModel;
    const hasProvider = provider !== undefined;
    const hasModel = model !== undefined;

    // WHY A PAIR OR NOTHING: a half supplied pair would silently fall back to the user's
    // default provider while the client believed it had chosen one, so it is a validation error.
    if (hasProvider !== hasModel) {
      ctx.addIssue({
        code: 'custom',
        path: [hasProvider ? 'embeddingModel' : 'embeddingProvider'],
        message: 'embeddingProvider and embeddingModel must be provided together',
      });
      return;
    }

    if (provider !== undefined && model !== undefined && !isValidEmbeddingModelPair(provider, model)) {
      ctx.addIssue({
        code: 'custom',
        path: ['embeddingModel'],
        message: 'Unsupported embedding provider and model pair',
      });
    }
  });

export type CreateSpaceBody = z.infer<typeof createSpaceBodySchema>;

export const updateSpaceBodySchema = z
  .object({
    name: spaceNameSchema.optional(),
    description: spaceDescriptionInputSchema.optional(),
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: 'At least one field is required',
  });

export type UpdateSpaceBody = z.infer<typeof updateSpaceBodySchema>;

export const listSpacesQuerySchema = z.object({
  status: z.enum(SPACE_LIST_STATUSES).default('active'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
});

export type ListSpacesQuery = z.infer<typeof listSpacesQuerySchema>;

export const listSpacesResponseSchema = z.object({
  items: z.array(spaceDtoSchema),
  nextCursor: z.string().nullable(),
  activeCount: z.number().int().nonnegative(),
  maxActiveSpaces: z.number().int().positive(),
});

export type ListSpacesResponse = z.infer<typeof listSpacesResponseSchema>;

export const spaceEnvelopeSchema = z.object({
  space: spaceDtoSchema,
});

export type SpaceEnvelope = z.infer<typeof spaceEnvelopeSchema>;

/**
 * WHY THE DECODED CURSOR CARRIES MICROSECOND TEXT, NOT AN ISO DATE:
 * PostgreSQL created_at keeps microseconds while JavaScript Date truncates to milliseconds.
 * Two spaces created inside the same millisecond would otherwise page past each other or
 * repeat, so the cursor carries the exact microsecond text plus the UUIDv7 tiebreak.
 */
export const SPACE_CURSOR_MICROSECOND_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export const spaceCursorSchema = z.object({
  createdAtUs: z.string().regex(SPACE_CURSOR_MICROSECOND_PATTERN),
  id: z.string().uuid(),
});

export type SpaceCursor = z.infer<typeof spaceCursorSchema>;

export const userProfileSchema = z.object({
  preferredLanguage: z.enum(SUPPORTED_UI_LANGUAGES),
  activeQuotaMode: z.enum(ACCOUNT_QUOTA_MODES),
});

export type UserProfileDto = z.infer<typeof userProfileSchema>;

export const quotaSummarySchema = z.object({
  storageBytesUsed: z.number().int().nonnegative(),
  storageBytesLimit: z.number().int().positive(),
  managedMicroUsdRemaining: z.number().int().nonnegative(),
});

export type QuotaSummaryDto = z.infer<typeof quotaSummarySchema>;

export const meResponseSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    email: z.string().min(3),
    emailVerified: z.boolean(),
  }),
  profile: userProfileSchema,
  quota: quotaSummarySchema,
});

export type MeResponse = z.infer<typeof meResponseSchema>;

export const updateMeBodySchema = z
  .object({
    name: z.string().trim().min(1).max(SYSTEM_LIMITS.maxUserNameLength).optional(),
    preferredLanguage: z.enum(SUPPORTED_UI_LANGUAGES).optional(),
  })
  .refine((value) => value.name !== undefined || value.preferredLanguage !== undefined, {
    message: 'At least one field is required',
  });

export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;

/**
 * WHY SIGNUP NAMES ARE BOUNDED HERE TOO:
 * Better Auth accepts a name at signup before any profile row exists, so the same 1..80 rule
 * must be enforced in the Better Auth database hook that trims and bounds it.
 */
export const signUpNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(SYSTEM_LIMITS.maxUserNameLength);

export const signUpPasswordSchema = z
  .string()
  .min(SYSTEM_LIMITS.minPasswordLength)
  .max(SYSTEM_LIMITS.maxPasswordLength);
