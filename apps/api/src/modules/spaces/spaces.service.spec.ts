import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createEntityId } from '@ai-companion/shared';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../../infrastructure/database/database.service.js';
import { SpacesService } from './spaces.service.js';

describe('SpacesService edge cases, model defaulting, and non-enumeration (Spec 0004 AC-5)', () => {
  it('rejects malformed or non-microsecond base64url pagination cursors with 400 VALIDATION_ERROR', async () => {
    const dbService = { getDb: vi.fn(() => ({})) } as unknown as DatabaseService;
    const service = new SpacesService(dbService);

    await expect(
      service.listSpaces('usr_1', { status: 'active', limit: 20, cursor: 'not-valid-json' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const badTimestampCursor = Buffer.from(
      JSON.stringify({ createdAtUs: '2026-12-29T00:00:00.000Z', id: createEntityId() }),
      'utf8',
    ).toString('base64url');

    await expect(
      service.listSpaces('usr_1', { status: 'active', limit: 20, cursor: badTimestampCursor }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('defaults embedding model to google-gemini/gemini-embedding-001 when user has only an active Gemini BYOK key', async () => {
    const now = new Date();
    let capturedValues: Record<string, unknown> | undefined;

    const mockTx = {
      select: vi
        .fn()
        // 1. FOR UPDATE lock on user_profiles
        .mockImplementationOnce(() => ({
          from: () => ({
            where: () => ({
              for: async () => [{ userId: 'usr_gem' }],
            }),
          }),
        }))
        // 2. active space count
        .mockImplementationOnce(() => ({
          from: () => ({
            where: async () => [{ activeCount: 0 }],
          }),
        }))
        // 3. active BYOK keys -> single google-gemini key
        .mockImplementationOnce(() => ({
          from: () => ({
            where: async () => [{ provider: 'google-gemini' }],
          }),
        })),
      insert: vi.fn(() => ({
        values: vi.fn((vals: Record<string, unknown>) => {
          capturedValues = vals;
          return {
            returning: async () => [
              {
                id: vals['id'],
                name: vals['name'],
                description: vals['description'],
                embeddingProvider: vals['embeddingProvider'],
                embeddingModel: vals['embeddingModel'],
                reindexStatus: vals['reindexStatus'],
                archivedAt: null,
                createdAt: now,
                updatedAt: now,
              },
            ],
          };
        }),
      })),
    };

    const dbService = {
      withTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockTx)),
    } as unknown as DatabaseService;

    const service = new SpacesService(dbService);
    const result = await service.createSpace('usr_gem', { name: 'Gemini Notes' });

    expect(capturedValues?.['embeddingProvider']).toBe('google-gemini');
    expect(capturedValues?.['embeddingModel']).toBe('gemini-embedding-001');
    expect(result.space.embeddingProvider).toBe('google-gemini');
    expect(result.space.embeddingModel).toBe('gemini-embedding-001');
    expect(result.space.reindexStatus).toBe('idle');
  });

  it('rejects space creation with 409 SPACE_LIMIT_REACHED when active count is already 20', async () => {
    const mockTx = {
      select: vi
        .fn()
        .mockImplementationOnce(() => ({
          from: () => ({
            where: () => ({
              for: async () => [{ userId: 'usr_full' }],
            }),
          }),
        }))
        .mockImplementationOnce(() => ({
          from: () => ({
            where: async () => [{ activeCount: 20 }],
          }),
        })),
    };

    const dbService = {
      withTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockTx)),
    } as unknown as DatabaseService;

    const service = new SpacesService(dbService);
    try {
      await service.createSpace('usr_full', { name: '21st Space' });
      expect.fail('Expected ConflictException');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'SPACE_LIMIT_REACHED',
      });
    }
  });

  it('returns 404 SPACE_NOT_FOUND (never 403) when a space is missing or owned by another user', async () => {
    const mockDb = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => [],
          }),
        }),
      })),
    };

    const dbService = {
      getDb: vi.fn(() => mockDb),
      withTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb)),
    } as unknown as DatabaseService;

    const service = new SpacesService(dbService);
    const foreignId = createEntityId();

    await expect(service.getSpaceById('usr_b', foreignId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.updateSpace('usr_b', foreignId, { name: 'Nope' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.archiveSpace('usr_b', foreignId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
