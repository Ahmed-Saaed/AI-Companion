import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../../infrastructure/database/database.service.js';
import { SavedService } from './saved.service.js';

function createChainableSelectMock(resultsQueue: unknown[][]) {
  const nextResult = () => Promise.resolve(resultsQueue.shift() ?? []);
  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    const pass = () => chain;
    chain.from = pass;
    chain.innerJoin = pass;
    chain.where = pass;
    chain.orderBy = pass;
    chain.limit = () => nextResult();
    // Allow awaiting directly when no .limit() is called (e.g. batched hydration queries)
    chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
      nextResult().then(resolve, reject);
    return chain;
  };
  return {
    select: vi.fn(() => makeChain()),
  };
}

describe('SavedService', () => {
  it('rejects malformed pagination cursors with 422 VALIDATION_ERROR', async () => {
    const db = createChainableSelectMock([]);
    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);

    await expect(
      service.listSavedItems('usr_1', { limit: 20, cursor: 'not-valid-base64' }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('returns 404 SPACE_NOT_FOUND when filtering by a foreign spaceId', async () => {
    const db = createChainableSelectMock([[]]);
    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);

    await expect(
      service.listSavedItems('usr_1', {
        limit: 20,
        spaceId: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('hydrates detached bookmarks with sourceAvailable: false while preserving excerpt and note', async () => {
    const savedId = '550e8400-e29b-41d4-a716-446655440010';
    const spaceId = '550e8400-e29b-41d4-a716-446655440011';
    const now = new Date('2026-12-30T01:00:00.000Z');

    const db = createChainableSelectMock([
      // listSavedItems main query
      [
        {
          id: savedId,
          knowledgeSpaceId: spaceId,
          sourceMessageId: null,
          sourceDocumentId: null,
          sourceChunkId: null,
          title: 'Ibn Khaldun on social cohesion',
          excerptMarkdown: 'Asabiyyah binds communities together across generations.',
          userNote: 'Key theme for chapter 3',
          createdAt: now,
          updatedAt: now,
          createdAtUs: '2026-12-30T01:00:00.000000Z',
        },
      ],
      // spaceNames hydration
      [{ id: spaceId, name: 'History' }],
    ]);

    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);
    const result = await service.listSavedItems('usr_1', { limit: 20 });

    expect(result.nextCursor).toBeNull();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: savedId,
      spaceName: 'History',
      sourceType: 'detached',
      sourceAvailable: false,
      title: 'Ibn Khaldun on social cohesion',
      userNote: 'Key theme for chapter 3',
      citations: [],
    });
  });

  it('returns 404 MESSAGE_NOT_FOUND when saving a foreign or missing assistant message', async () => {
    const db = createChainableSelectMock([[]]);
    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);

    await expect(
      service.createSavedItem('usr_1', {
        sourceMessageId: '550e8400-e29b-41d4-a716-446655440099',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('returns 404 CHUNK_NOT_FOUND when saving a foreign or deleted document chunk', async () => {
    const db = createChainableSelectMock([[]]);
    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);

    await expect(
      service.createSavedItem('usr_1', {
        sourceChunkId: '550e8400-e29b-41d4-a716-446655440098',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('returns 404 SAVED_ITEM_NOT_FOUND on update or delete of a foreign bookmark', async () => {
    const db = {
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: () => Promise.resolve([]),
          }),
        }),
      })),
      delete: vi.fn(() => ({
        where: () => ({
          returning: () => Promise.resolve([]),
        }),
      })),
    };
    const service = new SavedService({ getDb: () => db } as unknown as DatabaseService);

    await expect(
      service.updateSavedItem('usr_1', '550e8400-e29b-41d4-a716-446655440077', {
        title: 'Updated',
      }),
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.deleteSavedItem('usr_1', '550e8400-e29b-41d4-a716-446655440077'),
    ).rejects.toThrow(NotFoundException);
  });
});
