/**
 * WHY THESE TESTS PIN THE SHARED CONTRACT RATHER THAN THE API:
 * Spec 0004 AC-1 is the contract every later layer binds to: if the name ceiling, the
 * embedding pair rule, or the "at least one field" rule drifts here, the API and the phone
 * both inherit the drift silently. Each test names the acceptance criterion it covers.
 */
import { describe, expect, it } from 'vitest';
import {
  createSpaceBodySchema,
  isValidEmbeddingModelPair,
  listSpacesQuerySchema,
  meResponseSchema,
  spaceCursorSchema,
  spaceDescriptionInputSchema,
  spaceDtoSchema,
  spaceNameSchema,
  updateMeBodySchema,
  updateSpaceBodySchema,
  VALID_EMBEDDING_MODEL_PAIRS,
} from './auth-spaces.contracts.js';
import { SYSTEM_LIMITS } from './domain.js';

const validSpace = {
  id: '018f2b9c-7a4e-7c31-9f2a-1b3c4d5e6f70',
  name: 'Deep Work',
  description: null,
  embeddingProvider: 'openai',
  embeddingModel: 'text-embedding-3-small',
  reindexStatus: 'idle',
  archivedAt: null,
  createdAt: '2026-12-29T18:00:00.000Z',
  updatedAt: '2026-12-29T18:00:00.000Z',
} as const;

describe('embedding model pairs (covers: AC-1)', () => {
  it('accepts exactly the two supported pairs', () => {
    expect(VALID_EMBEDDING_MODEL_PAIRS).toHaveLength(2);
    expect(isValidEmbeddingModelPair('openai', 'text-embedding-3-small')).toBe(true);
    expect(isValidEmbeddingModelPair('google-gemini', 'gemini-embedding-001')).toBe(true);
  });

  it('rejects a cross provider pair that would mix vector spaces', () => {
    expect(isValidEmbeddingModelPair('openai', 'gemini-embedding-001')).toBe(false);
    expect(isValidEmbeddingModelPair('google-gemini', 'text-embedding-3-small')).toBe(false);
  });
});

describe('space name and description (covers: AC-1)', () => {
  it('trims a name and rejects empty or over long names', () => {
    expect(spaceNameSchema.parse('  Reading list  ')).toBe('Reading list');
    expect(spaceNameSchema.safeParse('   ').success).toBe(false);
    expect(
      spaceNameSchema.safeParse('x'.repeat(SYSTEM_LIMITS.maxSpaceNameLength + 1)).success,
    ).toBe(false);
    expect(spaceNameSchema.safeParse('x'.repeat(SYSTEM_LIMITS.maxSpaceNameLength)).success).toBe(
      true,
    );
  });

  it('normalizes a blank description to null and keeps real text', () => {
    expect(spaceDescriptionInputSchema.parse('   ')).toBeNull();
    expect(spaceDescriptionInputSchema.parse(null)).toBeNull();
    expect(spaceDescriptionInputSchema.parse('  Arabic grammar notes ')).toBe(
      'Arabic grammar notes',
    );
  });

  it('rejects a description past the ceiling', () => {
    expect(
      spaceDescriptionInputSchema.safeParse('y'.repeat(SYSTEM_LIMITS.maxSpaceDescriptionLength + 1))
        .success,
    ).toBe(false);
  });
});

describe('create space body (covers: AC-1)', () => {
  it('accepts a name alone so the server can default the embedding pair', () => {
    const parsed = createSpaceBodySchema.parse({ name: 'Reading list' });
    expect(parsed.embeddingProvider).toBeUndefined();
    expect(parsed.embeddingModel).toBeUndefined();
  });

  it('accepts a valid explicit pair', () => {
    const parsed = createSpaceBodySchema.parse({
      name: 'Reading list',
      embeddingProvider: 'google-gemini',
      embeddingModel: 'gemini-embedding-001',
    });
    expect(parsed.embeddingProvider).toBe('google-gemini');
  });

  it('rejects a half supplied pair', () => {
    expect(
      createSpaceBodySchema.safeParse({ name: 'Reading list', embeddingProvider: 'openai' }).success,
    ).toBe(false);
    expect(
      createSpaceBodySchema.safeParse({
        name: 'Reading list',
        embeddingModel: 'text-embedding-3-small',
      }).success,
    ).toBe(false);
  });

  it('rejects an unsupported provider and model combination', () => {
    expect(
      createSpaceBodySchema.safeParse({
        name: 'Reading list',
        embeddingProvider: 'openai',
        embeddingModel: 'gemini-embedding-001',
      }).success,
    ).toBe(false);
  });
});

describe('update space body (covers: AC-1)', () => {
  it('requires at least one field', () => {
    expect(updateSpaceBodySchema.safeParse({}).success).toBe(false);
  });

  it('accepts a rename or a cleared description', () => {
    expect(updateSpaceBodySchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
    expect(updateSpaceBodySchema.parse({ description: '   ' })).toEqual({ description: null });
  });
});

describe('list spaces query (covers: AC-1)', () => {
  it('defaults to active spaces with a page of twenty', () => {
    expect(listSpacesQuerySchema.parse({})).toEqual({ status: 'active', limit: 20 });
  });

  it('coerces a query string limit and rejects an out of range one', () => {
    expect(listSpacesQuerySchema.parse({ limit: '5' }).limit).toBe(5);
    expect(listSpacesQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(listSpacesQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listSpacesQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });
});

describe('space dto and cursor (covers: AC-1, AC-5)', () => {
  it('parses a space without leaking owner or deletion fields', () => {
    const parsed = spaceDtoSchema.parse(validSpace);
    expect(Object.keys(parsed).sort()).toEqual(
      [
        'archivedAt',
        'createdAt',
        'description',
        'embeddingModel',
        'embeddingProvider',
        'id',
        'name',
        'reindexStatus',
        'updatedAt',
      ].sort(),
    );
  });

  it('rejects a non uuid space id', () => {
    expect(spaceDtoSchema.safeParse({ ...validSpace, id: 'not-a-uuid' }).success).toBe(false);
  });

  it('requires a microsecond precision cursor and rejects a millisecond one', () => {
    const micro = {
      createdAtUs: '2026-12-29T18:00:00.123456Z',
      id: '018f2b9c-7a4e-7c31-9f2a-1b3c4d5e6f70',
    };
    expect(spaceCursorSchema.parse(micro)).toEqual(micro);
    expect(
      spaceCursorSchema.safeParse({ ...micro, createdAtUs: '2026-12-29T18:00:00.123Z' }).success,
    ).toBe(false);
  });
});

describe('profile contracts (covers: AC-1)', () => {
  it('parses a me payload with profile and quota', () => {
    const parsed = meResponseSchema.parse({
      user: {
        id: 'user_123',
        name: 'Ahmed',
        email: 'ahmed@example.com',
        emailVerified: false,
      },
      profile: { preferredLanguage: 'ar', activeQuotaMode: 'byok' },
      quota: { storageBytesUsed: 0, storageBytesLimit: 52_428_800, managedMicroUsdRemaining: 0 },
    });
    expect(parsed.profile.preferredLanguage).toBe('ar');
  });

  it('rejects an unsupported language', () => {
    expect(
      meResponseSchema.safeParse({
        user: { id: 'user_123', name: 'Ahmed', email: 'ahmed@example.com', emailVerified: false },
        profile: { preferredLanguage: 'fr', activeQuotaMode: 'byok' },
        quota: { storageBytesUsed: 0, storageBytesLimit: 1, managedMicroUsdRemaining: 0 },
      }).success,
    ).toBe(false);
  });

  it('requires at least one field when patching me', () => {
    expect(updateMeBodySchema.safeParse({}).success).toBe(false);
    expect(updateMeBodySchema.parse({ preferredLanguage: 'en' })).toEqual({
      preferredLanguage: 'en',
    });
    expect(
      updateMeBodySchema.safeParse({ name: 'x'.repeat(SYSTEM_LIMITS.maxUserNameLength + 1) })
        .success,
    ).toBe(false);
  });
});
