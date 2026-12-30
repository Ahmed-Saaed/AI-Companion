/**
 * WHY SpacesService ENFORCES OWNER SCOPING, 404 NON-ENUMERATION, AND FOR UPDATE LOCKING:
 * 1. Every query filters by `owner_user_id = currentUserId AND deleting_at IS NULL`.
 *    Foreign space IDs and missing space IDs both return HTTP 404 SPACE_NOT_FOUND (never 403)
 *    so callers cannot enumerate whether another user's UUID exists.
 * 2. Creating or restoring a space locks the user's 1:1 `user_profiles` row with
 *    `SELECT ... FOR UPDATE` inside a single transaction before counting active spaces,
 *    making it impossible for concurrent requests to race past SYSTEM_LIMITS.maxActiveSpacesPerUser (20).
 * 3. Pagination cursors encode PostgreSQL microsecond UTC timestamps (`createdAtUs`) + `id`
 *    in base64url so rows created within the same millisecond never skip or duplicate.
 */
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createEntityId,
  listSpacesResponseSchema,
  spaceDtoSchema,
  SYSTEM_LIMITS,
  type AiProviderId,
  type CreateSpaceRequest,
  type EmbeddingModelId,
  type ListSpacesQuery,
  type ListSpacesResponse,
  type SpaceDto,
  type SpaceResponse,
  type UpdateSpaceRequest,
} from '@ai-companion/shared';
import { and, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  knowledgeSpaces,
  userApiKeys,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';

const spaceCursorPayloadSchema = z.object({
  createdAtUs: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.string().uuid(),
});

type SpaceCursorPayload = z.infer<typeof spaceCursorPayloadSchema>;

function encodeSpaceCursor(payload: SpaceCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeSpaceCursor(rawCursor: string): SpaceCursorPayload {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(decoded);
    return spaceCursorPayloadSchema.parse(parsed);
  } catch {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid pagination cursor',
    });
  }
}

interface RawSpaceRow {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly embeddingProvider: string;
  readonly embeddingModel: string;
  readonly reindexStatus: string;
  readonly archivedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

function toSpaceDto(row: RawSpaceRow): SpaceDto {
  return spaceDtoSchema.parse({
    id: row.id,
    name: row.name,
    description: row.description,
    embeddingProvider: row.embeddingProvider,
    embeddingModel: row.embeddingModel,
    reindexStatus: row.reindexStatus,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

@Injectable()
export class SpacesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async listSpaces(userId: string, query: ListSpacesQuery): Promise<ListSpacesResponse> {
    const db = this.databaseService.getDb();
    const cursor = query.cursor ? decodeSpaceCursor(query.cursor) : null;

    const statusCondition =
      query.status === 'active'
        ? isNull(knowledgeSpaces.archivedAt)
        : isNotNull(knowledgeSpaces.archivedAt);

    const baseConditions = [
      eq(knowledgeSpaces.ownerUserId, userId),
      isNull(knowledgeSpaces.deletingAt),
      statusCondition,
    ];

    if (cursor) {
      baseConditions.push(
        sql`(${knowledgeSpaces.createdAt} < ${cursor.createdAtUs}::timestamptz OR (${knowledgeSpaces.createdAt} = ${cursor.createdAtUs}::timestamptz AND ${knowledgeSpaces.id} < ${cursor.id}::uuid))`,
      );
    }

    const [rows, activeCountRows] = await Promise.all([
      db
        .select({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
          createdAtUs: sql<string>`to_char(${knowledgeSpaces.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(knowledgeSpaces)
        .where(and(...baseConditions))
        .orderBy(desc(knowledgeSpaces.createdAt), desc(knowledgeSpaces.id))
        .limit(query.limit + 1),
      db
        .select({ activeCount: count() })
        .from(knowledgeSpaces)
        .where(
          and(
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.archivedAt),
            isNull(knowledgeSpaces.deletingAt),
          ),
        ),
    ]);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow
        ? encodeSpaceCursor({ createdAtUs: lastRow.createdAtUs, id: lastRow.id })
        : null;

    return listSpacesResponseSchema.parse({
      items: pageRows.map((row) => toSpaceDto(row)),
      nextCursor,
      activeCount: Number(activeCountRows[0]?.activeCount ?? 0),
      maxActiveSpaces: SYSTEM_LIMITS.maxActiveSpacesPerUser,
    });
  }

  async createSpace(userId: string, input: CreateSpaceRequest): Promise<SpaceResponse> {
    const created = await this.databaseService.withTransaction(async (tx) => {
      // Lock the 1:1 user_profiles row so parallel POST /v1/spaces or restore requests
      // from the same user serialize cleanly around the 20 active spaces cap.
      await tx
        .select({ userId: userProfiles.userId })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .for('update');

      const [countRow] = await tx
        .select({ activeCount: count() })
        .from(knowledgeSpaces)
        .where(
          and(
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.archivedAt),
            isNull(knowledgeSpaces.deletingAt),
          ),
        );

      const activeCount = Number(countRow?.activeCount ?? 0);
      if (activeCount >= SYSTEM_LIMITS.maxActiveSpacesPerUser) {
        throw new ConflictException({
          code: 'SPACE_LIMIT_REACHED',
          message: `You can have at most ${SYSTEM_LIMITS.maxActiveSpacesPerUser} active knowledge spaces. Archive an unused space before creating a new one.`,
        });
      }

      let embeddingProvider: AiProviderId;
      let embeddingModel: EmbeddingModelId;

      if (input.embeddingProvider && input.embeddingModel) {
        embeddingProvider = input.embeddingProvider;
        embeddingModel = input.embeddingModel;
      } else {
        const activeKeys = await tx
          .select({ provider: userApiKeys.provider })
          .from(userApiKeys)
          .where(and(eq(userApiKeys.ownerUserId, userId), eq(userApiKeys.healthStatus, 'active')));

        if (activeKeys.length === 1 && activeKeys[0]?.provider === 'google-gemini') {
          embeddingProvider = 'google-gemini';
          embeddingModel = 'gemini-embedding-001';
        } else {
          embeddingProvider = 'openai';
          embeddingModel = 'text-embedding-3-small';
        }
      }

      const [inserted] = await tx
        .insert(knowledgeSpaces)
        .values({
          id: createEntityId(),
          ownerUserId: userId,
          name: input.name,
          description: input.description ?? null,
          embeddingProvider,
          embeddingModel,
          reindexStatus: 'idle',
        })
        .returning({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
        });

      if (!inserted) {
        throw new Error('Failed to insert knowledge space');
      }

      return inserted;
    });

    return { space: toSpaceDto(created) };
  }

  async getSpaceById(userId: string, spaceId: string): Promise<SpaceResponse> {
    const db = this.databaseService.getDb();
    const [row] = await db
      .select({
        id: knowledgeSpaces.id,
        name: knowledgeSpaces.name,
        description: knowledgeSpaces.description,
        embeddingProvider: knowledgeSpaces.embeddingProvider,
        embeddingModel: knowledgeSpaces.embeddingModel,
        reindexStatus: knowledgeSpaces.reindexStatus,
        archivedAt: knowledgeSpaces.archivedAt,
        createdAt: knowledgeSpaces.createdAt,
        updatedAt: knowledgeSpaces.updatedAt,
      })
      .from(knowledgeSpaces)
      .where(
        and(
          eq(knowledgeSpaces.id, spaceId),
          eq(knowledgeSpaces.ownerUserId, userId),
          isNull(knowledgeSpaces.deletingAt),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException({
        code: 'SPACE_NOT_FOUND',
        message: 'Knowledge space not found',
      });
    }

    return { space: toSpaceDto(row) };
  }

  async updateSpace(
    userId: string,
    spaceId: string,
    input: UpdateSpaceRequest,
  ): Promise<SpaceResponse> {
    const db = this.databaseService.getDb();
    const updates: { name?: string; description?: string | null; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) {
      updates.name = input.name;
    }
    if (input.description !== undefined) {
      updates.description = input.description;
    }

    const [updated] = await db
      .update(knowledgeSpaces)
      .set(updates)
      .where(
        and(
          eq(knowledgeSpaces.id, spaceId),
          eq(knowledgeSpaces.ownerUserId, userId),
          isNull(knowledgeSpaces.deletingAt),
        ),
      )
      .returning({
        id: knowledgeSpaces.id,
        name: knowledgeSpaces.name,
        description: knowledgeSpaces.description,
        embeddingProvider: knowledgeSpaces.embeddingProvider,
        embeddingModel: knowledgeSpaces.embeddingModel,
        reindexStatus: knowledgeSpaces.reindexStatus,
        archivedAt: knowledgeSpaces.archivedAt,
        createdAt: knowledgeSpaces.createdAt,
        updatedAt: knowledgeSpaces.updatedAt,
      });

    if (!updated) {
      throw new NotFoundException({
        code: 'SPACE_NOT_FOUND',
        message: 'Knowledge space not found',
      });
    }

    return { space: toSpaceDto(updated) };
  }

  async archiveSpace(userId: string, spaceId: string): Promise<SpaceResponse> {
    const archived = await this.databaseService.withTransaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
        })
        .from(knowledgeSpaces)
        .where(
          and(
            eq(knowledgeSpaces.id, spaceId),
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.deletingAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException({
          code: 'SPACE_NOT_FOUND',
          message: 'Knowledge space not found',
        });
      }

      if (existing.archivedAt !== null) {
        return existing;
      }

      const now = new Date();
      const [updated] = await tx
        .update(knowledgeSpaces)
        .set({ archivedAt: now, updatedAt: now })
        .where(
          and(
            eq(knowledgeSpaces.id, spaceId),
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.deletingAt),
          ),
        )
        .returning({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
        });

      if (!updated) {
        throw new NotFoundException({
          code: 'SPACE_NOT_FOUND',
          message: 'Knowledge space not found',
        });
      }

      return updated;
    });

    return { space: toSpaceDto(archived) };
  }

  async restoreSpace(userId: string, spaceId: string): Promise<SpaceResponse> {
    const restored = await this.databaseService.withTransaction(async (tx) => {
      // Lock user_profiles row before checking active space capacity so parallel restores
      // and creates cannot exceed 20 active spaces.
      await tx
        .select({ userId: userProfiles.userId })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .for('update');

      const [existing] = await tx
        .select({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
        })
        .from(knowledgeSpaces)
        .where(
          and(
            eq(knowledgeSpaces.id, spaceId),
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.deletingAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException({
          code: 'SPACE_NOT_FOUND',
          message: 'Knowledge space not found',
        });
      }

      // Check archived_at IS NULL before checking the 20 active cap so retrying restore
      // on an already-active space while the user sits at 20/20 stays idempotent (200 OK).
      if (existing.archivedAt === null) {
        return existing;
      }

      const [countRow] = await tx
        .select({ activeCount: count() })
        .from(knowledgeSpaces)
        .where(
          and(
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.archivedAt),
            isNull(knowledgeSpaces.deletingAt),
          ),
        );

      const activeCount = Number(countRow?.activeCount ?? 0);
      if (activeCount >= SYSTEM_LIMITS.maxActiveSpacesPerUser) {
        throw new ConflictException({
          code: 'SPACE_LIMIT_REACHED',
          message: `You already have ${SYSTEM_LIMITS.maxActiveSpacesPerUser} active knowledge spaces. Archive another space before restoring this one.`,
        });
      }

      const [updated] = await tx
        .update(knowledgeSpaces)
        .set({ archivedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(knowledgeSpaces.id, spaceId),
            eq(knowledgeSpaces.ownerUserId, userId),
            isNull(knowledgeSpaces.deletingAt),
          ),
        )
        .returning({
          id: knowledgeSpaces.id,
          name: knowledgeSpaces.name,
          description: knowledgeSpaces.description,
          embeddingProvider: knowledgeSpaces.embeddingProvider,
          embeddingModel: knowledgeSpaces.embeddingModel,
          reindexStatus: knowledgeSpaces.reindexStatus,
          archivedAt: knowledgeSpaces.archivedAt,
          createdAt: knowledgeSpaces.createdAt,
          updatedAt: knowledgeSpaces.updatedAt,
        });

      if (!updated) {
        throw new NotFoundException({
          code: 'SPACE_NOT_FOUND',
          message: 'Knowledge space not found',
        });
      }

      return updated;
    });

    return { space: toSpaceDto(restored) };
  }
}
