/**
 * WHY SavedService HYDRATES LIVE CITATIONS WHILE PRESERVING DETACHED BOOKMARKS:
 * 1. saved_items uses ON DELETE SET NULL on source_message_id, source_document_id, and
 *    source_chunk_id (Spec 0002). If the user deletes a book or conversation later, their
 *    personal bookmark (title, excerptMarkdown, userNote) survives intact and hydrates with
 *    sourceAvailable: false so the UI shows a calm "Original source removed" badge instead
 *    of a broken link.
 * 2. Because source_message_id and source_chunk_id are single-column FKs, createSavedItem
 *    explicitly enforces ownerUserId ownership on the source message or chunk before insert,
 *    returning 404 on foreign or missing IDs to prevent cross-tenant enumeration.
 * 3. Re-saving the same sourceMessageId or sourceChunkId is idempotent so double taps or
 *    retried mobile requests never create duplicate bookmarks.
 */
import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  createEntityId,
  createSavedItemResponseSchema,
  deleteSavedItemResponseSchema,
  listSavedItemsResponseSchema,
  messageCitationDtoSchema,
  savedItemDtoSchema,
  savedItemResponseSchema,
  SYSTEM_LIMITS,
  trimToCodePoints,
  type CreateSavedItemRequest,
  type CreateSavedItemResponse,
  type DeleteSavedItemResponse,
  type ListSavedItemsQuery,
  type ListSavedItemsResponse,
  type MessageCitationDto,
  type SavedItemDto,
  type SavedItemResponse,
  type SavedItemSourceType,
  type UpdateSavedItemRequest,
} from '@ai-companion/shared';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  conversations,
  documentChunks,
  documents,
  knowledgeSpaces,
  messageCitations,
  messages,
  savedItems,
} from '../../infrastructure/database/schema/index.js';

const savedCursorPayloadSchema = z.object({
  ts: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.string().uuid(),
});

type SavedCursorPayload = z.infer<typeof savedCursorPayloadSchema>;

function encodeSavedCursor(payload: SavedCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeSavedCursor(rawCursor: string): SavedCursorPayload {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    return savedCursorPayloadSchema.parse(JSON.parse(decoded));
  } catch {
    throw new UnprocessableEntityException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid pagination cursor',
    });
  }
}

interface RawSavedItemRow {
  readonly id: string;
  readonly knowledgeSpaceId: string | null;
  readonly sourceMessageId: string | null;
  readonly sourceDocumentId: string | null;
  readonly sourceChunkId: string | null;
  readonly title: string;
  readonly excerptMarkdown: string;
  readonly userNote: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

@Injectable()
export class SavedService {
  constructor(private readonly dbService: DatabaseService) {}

  async listSavedItems(
    ownerUserId: string,
    query: ListSavedItemsQuery,
  ): Promise<ListSavedItemsResponse> {
    if (query.spaceId) {
      await this.requireOwnedSpace(ownerUserId, query.spaceId);
    }

    const cursor = query.cursor ? decodeSavedCursor(query.cursor) : null;
    const whereConditions = [eq(savedItems.ownerUserId, ownerUserId)];

    if (query.spaceId) {
      whereConditions.push(eq(savedItems.knowledgeSpaceId, query.spaceId));
    }

    if (cursor) {
      whereConditions.push(
        sql`(${savedItems.createdAt}, ${savedItems.id}) < (${cursor.ts}::timestamptz, ${cursor.id}::uuid)`,
      );
    }

    const rows = await this.dbService
      .getDb()
      .select({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
        createdAtUs: sql<string>`to_char(${savedItems.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(savedItems)
      .where(and(...whereConditions))
      .orderBy(desc(savedItems.createdAt), desc(savedItems.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow ? encodeSavedCursor({ ts: lastRow.createdAtUs, id: lastRow.id }) : null;

    const hydrated = await this.hydrateSavedItems(ownerUserId, pageRows);
    return listSavedItemsResponseSchema.parse({
      items: hydrated,
      nextCursor,
    });
  }

  async createSavedItem(
    ownerUserId: string,
    input: CreateSavedItemRequest,
  ): Promise<CreateSavedItemResponse> {
    if (input.sourceMessageId) {
      return this.saveFromMessage(ownerUserId, input.sourceMessageId, input);
    }
    return this.saveFromChunk(ownerUserId, input.sourceChunkId!, input);
  }

  async updateSavedItem(
    ownerUserId: string,
    savedItemId: string,
    input: UpdateSavedItemRequest,
  ): Promise<SavedItemResponse> {
    const patch: { title?: string; userNote?: string | null; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (input.title !== undefined) {
      patch.title = input.title;
    }
    if (input.userNote !== undefined) {
      patch.userNote = input.userNote;
    }

    const [updated] = await this.dbService
      .getDb()
      .update(savedItems)
      .set(patch)
      .where(and(eq(savedItems.id, savedItemId), eq(savedItems.ownerUserId, ownerUserId)))
      .returning({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
      });

    if (!updated) {
      throw new NotFoundException({
        code: 'SAVED_ITEM_NOT_FOUND',
        message: 'Saved bookmark not found',
      });
    }

    const [hydrated] = await this.hydrateSavedItems(ownerUserId, [updated]);
    return savedItemResponseSchema.parse({ savedItem: hydrated });
  }

  async deleteSavedItem(
    ownerUserId: string,
    savedItemId: string,
  ): Promise<DeleteSavedItemResponse> {
    const [deleted] = await this.dbService
      .getDb()
      .delete(savedItems)
      .where(and(eq(savedItems.id, savedItemId), eq(savedItems.ownerUserId, ownerUserId)))
      .returning({ id: savedItems.id });

    if (!deleted) {
      throw new NotFoundException({
        code: 'SAVED_ITEM_NOT_FOUND',
        message: 'Saved bookmark not found',
      });
    }

    return deleteSavedItemResponseSchema.parse({
      savedItemId: deleted.id,
      deleted: true,
    });
  }

  private async saveFromMessage(
    ownerUserId: string,
    sourceMessageId: string,
    input: CreateSavedItemRequest,
  ): Promise<CreateSavedItemResponse> {
    const [msg] = await this.dbService
      .getDb()
      .select({
        id: messages.id,
        content: messages.content,
        role: messages.role,
        status: messages.status,
        conversationId: conversations.id,
        conversationTitle: conversations.title,
        knowledgeSpaceId: conversations.knowledgeSpaceId,
      })
      .from(messages)
      .innerJoin(
        conversations,
        and(
          eq(conversations.id, messages.conversationId),
          eq(conversations.ownerUserId, ownerUserId),
          isNull(conversations.deletingAt),
        ),
      )
      .where(
        and(
          eq(messages.id, sourceMessageId),
          eq(messages.ownerUserId, ownerUserId),
          eq(messages.role, 'assistant'),
          eq(messages.status, 'completed'),
        ),
      )
      .limit(1);

    if (!msg) {
      throw new NotFoundException({
        code: 'MESSAGE_NOT_FOUND',
        message: 'Assistant message not found',
      });
    }

    const [existing] = await this.dbService
      .getDb()
      .select({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
      })
      .from(savedItems)
      .where(
        and(
          eq(savedItems.ownerUserId, ownerUserId),
          eq(savedItems.sourceMessageId, sourceMessageId),
        ),
      )
      .limit(1);

    if (existing) {
      let row = existing;
      if (input.title !== undefined || input.userNote !== undefined) {
        const [patched] = await this.dbService
          .getDb()
          .update(savedItems)
          .set({
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.userNote !== undefined ? { userNote: input.userNote } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(savedItems.id, existing.id), eq(savedItems.ownerUserId, ownerUserId)))
          .returning({
            id: savedItems.id,
            knowledgeSpaceId: savedItems.knowledgeSpaceId,
            sourceMessageId: savedItems.sourceMessageId,
            sourceDocumentId: savedItems.sourceDocumentId,
            sourceChunkId: savedItems.sourceChunkId,
            title: savedItems.title,
            excerptMarkdown: savedItems.excerptMarkdown,
            userNote: savedItems.userNote,
            createdAt: savedItems.createdAt,
            updatedAt: savedItems.updatedAt,
          });
        if (patched) {
          row = patched;
        }
      }

      const [hydrated] = await this.hydrateSavedItems(ownerUserId, [row]);
      return createSavedItemResponseSchema.parse({
        savedItem: hydrated,
        alreadySaved: true,
      });
    }

    const defaultTitle =
      trimToCodePoints(msg.conversationTitle.trim(), SYSTEM_LIMITS.maxSavedItemTitleLength) ||
      'Saved answer';
    const excerpt =
      trimToCodePoints(msg.content.trim(), SYSTEM_LIMITS.maxSavedItemExcerptLength) || defaultTitle;

    const [inserted] = await this.dbService
      .getDb()
      .insert(savedItems)
      .values({
        id: createEntityId(),
        ownerUserId,
        knowledgeSpaceId: msg.knowledgeSpaceId,
        sourceMessageId: msg.id,
        title: input.title ?? defaultTitle,
        excerptMarkdown: excerpt,
        userNote: input.userNote ?? null,
      })
      .returning({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
      });

    const [hydrated] = await this.hydrateSavedItems(ownerUserId, [inserted!]);
    return createSavedItemResponseSchema.parse({
      savedItem: hydrated,
      alreadySaved: false,
    });
  }

  private async saveFromChunk(
    ownerUserId: string,
    sourceChunkId: string,
    input: CreateSavedItemRequest,
  ): Promise<CreateSavedItemResponse> {
    const [chunk] = await this.dbService
      .getDb()
      .select({
        id: documentChunks.id,
        content: documentChunks.content,
        sectionPath: documentChunks.sectionPath,
        pageNumber: documentChunks.pageNumber,
        documentId: documents.id,
        knowledgeSpaceId: documents.knowledgeSpaceId,
        documentTitle: sql<string>`COALESCE(${documents.title}, ${documents.originalFilename})`,
      })
      .from(documentChunks)
      .innerJoin(
        documents,
        and(
          eq(documents.id, documentChunks.documentId),
          eq(documents.ownerUserId, ownerUserId),
          notInArray(documents.status, ['deleting', 'deleted']),
        ),
      )
      .where(and(eq(documentChunks.id, sourceChunkId), eq(documentChunks.ownerUserId, ownerUserId)))
      .limit(1);

    if (!chunk) {
      throw new NotFoundException({
        code: 'CHUNK_NOT_FOUND',
        message: 'Document passage not found',
      });
    }

    const [existing] = await this.dbService
      .getDb()
      .select({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
      })
      .from(savedItems)
      .where(
        and(eq(savedItems.ownerUserId, ownerUserId), eq(savedItems.sourceChunkId, sourceChunkId)),
      )
      .limit(1);

    if (existing) {
      let row = existing;
      if (input.title !== undefined || input.userNote !== undefined) {
        const [patched] = await this.dbService
          .getDb()
          .update(savedItems)
          .set({
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.userNote !== undefined ? { userNote: input.userNote } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(savedItems.id, existing.id), eq(savedItems.ownerUserId, ownerUserId)))
          .returning({
            id: savedItems.id,
            knowledgeSpaceId: savedItems.knowledgeSpaceId,
            sourceMessageId: savedItems.sourceMessageId,
            sourceDocumentId: savedItems.sourceDocumentId,
            sourceChunkId: savedItems.sourceChunkId,
            title: savedItems.title,
            excerptMarkdown: savedItems.excerptMarkdown,
            userNote: savedItems.userNote,
            createdAt: savedItems.createdAt,
            updatedAt: savedItems.updatedAt,
          });
        if (patched) {
          row = patched;
        }
      }

      const [hydrated] = await this.hydrateSavedItems(ownerUserId, [row]);
      return createSavedItemResponseSchema.parse({
        savedItem: hydrated,
        alreadySaved: true,
      });
    }

    const rawDefaultTitle = chunk.sectionPath
      ? `${chunk.documentTitle} · ${chunk.sectionPath}`
      : chunk.documentTitle;
    const defaultTitle =
      trimToCodePoints(rawDefaultTitle.trim(), SYSTEM_LIMITS.maxSavedItemTitleLength) ||
      'Saved passage';
    const excerpt =
      trimToCodePoints(chunk.content.trim(), SYSTEM_LIMITS.maxSavedItemExcerptLength) ||
      defaultTitle;

    const [inserted] = await this.dbService
      .getDb()
      .insert(savedItems)
      .values({
        id: createEntityId(),
        ownerUserId,
        knowledgeSpaceId: chunk.knowledgeSpaceId,
        sourceDocumentId: chunk.documentId,
        sourceChunkId: chunk.id,
        title: input.title ?? defaultTitle,
        excerptMarkdown: excerpt,
        userNote: input.userNote ?? null,
      })
      .returning({
        id: savedItems.id,
        knowledgeSpaceId: savedItems.knowledgeSpaceId,
        sourceMessageId: savedItems.sourceMessageId,
        sourceDocumentId: savedItems.sourceDocumentId,
        sourceChunkId: savedItems.sourceChunkId,
        title: savedItems.title,
        excerptMarkdown: savedItems.excerptMarkdown,
        userNote: savedItems.userNote,
        createdAt: savedItems.createdAt,
        updatedAt: savedItems.updatedAt,
      });

    const [hydrated] = await this.hydrateSavedItems(ownerUserId, [inserted!]);
    return createSavedItemResponseSchema.parse({
      savedItem: hydrated,
      alreadySaved: false,
    });
  }

  private async hydrateSavedItems(
    ownerUserId: string,
    rows: readonly RawSavedItemRow[],
  ): Promise<SavedItemDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const spaceIds = Array.from(
      new Set(rows.map((r) => r.knowledgeSpaceId).filter((id): id is string => id !== null)),
    );
    const messageIds = Array.from(
      new Set(rows.map((r) => r.sourceMessageId).filter((id): id is string => id !== null)),
    );
    const chunkIds = Array.from(
      new Set(rows.map((r) => r.sourceChunkId).filter((id): id is string => id !== null)),
    );

    const [spaceRows, messageRows, citationRows, chunkRows] = await Promise.all([
      spaceIds.length > 0
        ? this.dbService
            .getDb()
            .select({ id: knowledgeSpaces.id, name: knowledgeSpaces.name })
            .from(knowledgeSpaces)
            .where(
              and(
                eq(knowledgeSpaces.ownerUserId, ownerUserId),
                inArray(knowledgeSpaces.id, spaceIds),
              ),
            )
        : Promise.resolve([]),
      messageIds.length > 0
        ? this.dbService
            .getDb()
            .select({
              id: messages.id,
              conversationId: messages.conversationId,
            })
            .from(messages)
            .innerJoin(
              conversations,
              and(
                eq(conversations.id, messages.conversationId),
                eq(conversations.ownerUserId, ownerUserId),
                isNull(conversations.deletingAt),
              ),
            )
            .where(and(eq(messages.ownerUserId, ownerUserId), inArray(messages.id, messageIds)))
        : Promise.resolve([]),
      messageIds.length > 0
        ? this.dbService
            .getDb()
            .select({
              id: messageCitations.id,
              assistantMessageId: messageCitations.assistantMessageId,
              rank: messageCitations.rank,
              documentId: messageCitations.documentId,
              chunkId: messageCitations.chunkId,
              relevanceScore: messageCitations.relevanceScore,
              documentTitle: sql<string>`COALESCE(${documents.title}, ${documents.originalFilename})`,
              pageNumber: documentChunks.pageNumber,
              pageEnd: sql<
                number | null
              >`CASE WHEN (${documentChunks.metadata}->>'pageEnd') ~ '^[0-9]+$' THEN (${documentChunks.metadata}->>'pageEnd')::integer ELSE NULL END`,
              sectionPath: documentChunks.sectionPath,
              excerpt: documentChunks.content,
            })
            .from(messageCitations)
            .innerJoin(
              documentChunks,
              and(
                eq(documentChunks.id, messageCitations.chunkId),
                eq(documentChunks.ownerUserId, ownerUserId),
              ),
            )
            .innerJoin(
              documents,
              and(
                eq(documents.id, messageCitations.documentId),
                eq(documents.ownerUserId, ownerUserId),
                notInArray(documents.status, ['deleting', 'deleted']),
              ),
            )
            .where(
              and(
                eq(messageCitations.ownerUserId, ownerUserId),
                inArray(messageCitations.assistantMessageId, messageIds),
              ),
            )
            .orderBy(asc(messageCitations.rank))
        : Promise.resolve([]),
      chunkIds.length > 0
        ? this.dbService
            .getDb()
            .select({
              id: documentChunks.id,
              documentId: documents.id,
              documentTitle: sql<string>`COALESCE(${documents.title}, ${documents.originalFilename})`,
              sectionPath: documentChunks.sectionPath,
              pageNumber: documentChunks.pageNumber,
              pageEnd: sql<
                number | null
              >`CASE WHEN (${documentChunks.metadata}->>'pageEnd') ~ '^[0-9]+$' THEN (${documentChunks.metadata}->>'pageEnd')::integer ELSE NULL END`,
            })
            .from(documentChunks)
            .innerJoin(
              documents,
              and(
                eq(documents.id, documentChunks.documentId),
                eq(documents.ownerUserId, ownerUserId),
                notInArray(documents.status, ['deleting', 'deleted']),
              ),
            )
            .where(
              and(
                eq(documentChunks.ownerUserId, ownerUserId),
                inArray(documentChunks.id, chunkIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const spaceNameById = new Map(spaceRows.map((s) => [s.id, s.name]));
    const conversationIdByMessageId = new Map(messageRows.map((m) => [m.id, m.conversationId]));
    const chunkMetaById = new Map(chunkRows.map((c) => [c.id, c]));

    const citationsByMessageId = new Map<string, MessageCitationDto[]>();
    for (const cit of citationRows) {
      const list = citationsByMessageId.get(cit.assistantMessageId) ?? [];
      list.push(
        messageCitationDtoSchema.parse({
          id: cit.id,
          rank: cit.rank,
          documentId: cit.documentId,
          chunkId: cit.chunkId,
          documentTitle: cit.documentTitle,
          pageNumber: cit.pageNumber,
          pageEnd: cit.pageEnd === null ? null : Number(cit.pageEnd),
          sectionPath: cit.sectionPath,
          excerpt: cit.excerpt,
          relevanceScore: cit.relevanceScore,
        }),
      );
      citationsByMessageId.set(cit.assistantMessageId, list);
    }

    return rows.map((row) => {
      const sourceType: SavedItemSourceType = row.sourceMessageId
        ? 'message'
        : row.sourceChunkId
          ? 'chunk'
          : 'detached';
      const sourceConversationId = row.sourceMessageId
        ? (conversationIdByMessageId.get(row.sourceMessageId) ?? null)
        : null;
      const chunkMeta = row.sourceChunkId ? (chunkMetaById.get(row.sourceChunkId) ?? null) : null;
      const sourceAvailable =
        sourceType === 'message'
          ? sourceConversationId !== null
          : sourceType === 'chunk'
            ? chunkMeta !== null
            : false;

      return savedItemDtoSchema.parse({
        id: row.id,
        knowledgeSpaceId: row.knowledgeSpaceId,
        spaceName: row.knowledgeSpaceId ? (spaceNameById.get(row.knowledgeSpaceId) ?? null) : null,
        sourceType,
        sourceAvailable,
        sourceMessageId: row.sourceMessageId,
        sourceConversationId,
        sourceDocumentId: chunkMeta?.documentId ?? row.sourceDocumentId,
        sourceChunkId: row.sourceChunkId,
        sourceDocumentTitle: chunkMeta?.documentTitle ?? null,
        sourceSectionPath: chunkMeta?.sectionPath ?? null,
        sourcePageNumber: chunkMeta?.pageNumber ?? null,
        sourcePageEnd:
          chunkMeta?.pageEnd === null || chunkMeta?.pageEnd === undefined
            ? null
            : Number(chunkMeta.pageEnd),
        title: row.title,
        excerptMarkdown: row.excerptMarkdown,
        userNote: row.userNote,
        citations: row.sourceMessageId ? (citationsByMessageId.get(row.sourceMessageId) ?? []) : [],
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      });
    });
  }

  private async requireOwnedSpace(ownerUserId: string, spaceId: string): Promise<void> {
    const [space] = await this.dbService
      .getDb()
      .select({ id: knowledgeSpaces.id })
      .from(knowledgeSpaces)
      .where(
        and(
          eq(knowledgeSpaces.id, spaceId),
          eq(knowledgeSpaces.ownerUserId, ownerUserId),
          isNull(knowledgeSpaces.deletingAt),
        ),
      )
      .limit(1);

    if (!space) {
      throw new NotFoundException({
        code: 'SPACE_NOT_FOUND',
        message: 'Knowledge space not found',
      });
    }
  }
}
