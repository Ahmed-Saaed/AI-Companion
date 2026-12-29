/**
 * WHY THIS SEED SCRIPT IS STRICTLY LOCAL-ONLY AND IDEMPOTENT:
 * Developers and integration tests need a predictable bilingual dataset (user, profile,
 * BYOK quota balance, space, indexed document, chunks, and L2-normalized 1536-dim vectors)
 * without requiring MinIO files or external OpenAI/Gemini API keys. Refusing execution
 * when NODE_ENV === 'production' prevents accidental test data in live deployments.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMBEDDING_VECTOR_DIMENSIONS, SYSTEM_LIMITS } from '@ai-companion/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { normalizeAndValidateL2Vector1536, normalizeArabicSearchText } from '../ports/index.js';
import * as schema from './schema/index.js';

export const SEED_IDS = {
  userId: 'seed_user_local_dev',
  spaceId: '01950000-0000-7000-8000-000000000001',
  documentId: '01950000-0000-7000-8000-000000000002',
  chunkEnId: '01950000-0000-7000-8000-000000000003',
  chunkArId: '01950000-0000-7000-8000-000000000004',
  embeddingEnId: '01950000-0000-7000-8000-000000000005',
  embeddingArId: '01950000-0000-7000-8000-000000000006',
} as const;

function buildDeterministicVector(seedIndex: number): number[] {
  const raw = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
  raw[seedIndex % EMBEDDING_VECTOR_DIMENSIONS] = 0.8;
  raw[(seedIndex + 1) % EMBEDDING_VECTOR_DIMENSIONS] = 0.6;
  return [...normalizeAndValidateL2Vector1536(raw)];
}

export async function seedLocalDatabase(
  connectionString: string,
  nodeEnv: string | undefined = process.env['NODE_ENV'],
): Promise<void> {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to run db:seed when NODE_ENV === "production".');
  }

  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  const enContent =
    'Active recall and spaced repetition strengthen long-term memory by retrieving knowledge right before forgetting sets in.';
  const arContent = 'إِنَّ الْمَعْرِفَةَ الْحَقِيقِيَّةَ تَثْبُتُ بِالْمُرَاجَعَةِ الْمُتَبَاعِدَةِ وَالاسْتِرْجَاعِ النَّشِطِ.';
  const contentHash = createHash('sha256').update(`${enContent}\n${arContent}`).digest('hex');

  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.user)
        .values({
          id: SEED_IDS.userId,
          name: 'Local Reader',
          email: 'local-reader@ai-companion.test',
          emailVerified: true,
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.userProfiles)
        .values({
          userId: SEED_IDS.userId,
          preferredLanguage: 'en',
          activeQuotaMode: 'byok',
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.quotaBalances)
        .values({
          ownerUserId: SEED_IDS.userId,
          managedMicroUsdRemaining: 0,
          managedMicroUsdReserved: 0,
          managedMicroUsdSpent: 0,
          storageBytesUsed: 1024,
          storageBytesLimit: SYSTEM_LIMITS.freeByokStorageCapBytes,
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.knowledgeSpaces)
        .values({
          id: SEED_IDS.spaceId,
          ownerUserId: SEED_IDS.userId,
          name: 'Starter Reading Shelf',
          description: 'Local seed space for bilingual retrieval and memory verification.',
          embeddingProvider: 'openai',
          embeddingModel: 'text-embedding-3-small',
          reindexStatus: 'idle',
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.documents)
        .values({
          id: SEED_IDS.documentId,
          knowledgeSpaceId: SEED_IDS.spaceId,
          ownerUserId: SEED_IDS.userId,
          originalFilename: 'memory-principles.md',
          normalizedFilename: 'memory-principles.md',
          format: 'md',
          mimeType: 'text/markdown',
          byteSize: 1024,
          objectStorageKey: `users/${SEED_IDS.userId}/spaces/${SEED_IDS.spaceId}/docs/${SEED_IDS.documentId}/memory-principles.md`,
          contentHash,
          status: 'indexed',
          pageCount: 1,
          language: 'mixed',
          indexedAt: new Date('2026-12-29T00:00:00.000Z'),
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.documentChunks)
        .values([
          {
            id: SEED_IDS.chunkEnId,
            documentId: SEED_IDS.documentId,
            knowledgeSpaceId: SEED_IDS.spaceId,
            ownerUserId: SEED_IDS.userId,
            ordinal: 0,
            content: enContent,
            normalizedContent: normalizeArabicSearchText(enContent),
            tokenCount: 22,
            pageNumber: 1,
            sectionPath: 'Chapter 1 / Spaced Repetition',
            charStart: 0,
            charEnd: enContent.length,
          },
          {
            id: SEED_IDS.chunkArId,
            documentId: SEED_IDS.documentId,
            knowledgeSpaceId: SEED_IDS.spaceId,
            ownerUserId: SEED_IDS.userId,
            ordinal: 1,
            content: arContent,
            normalizedContent: normalizeArabicSearchText(arContent),
            tokenCount: 19,
            pageNumber: 1,
            sectionPath: 'الفصل الأول / الذاكرة النشطة',
            charStart: enContent.length + 1,
            charEnd: enContent.length + 1 + arContent.length,
          },
        ])
        .onConflictDoNothing();

      await tx
        .insert(schema.documentChunkEmbeddings)
        .values([
          {
            id: SEED_IDS.embeddingEnId,
            chunkId: SEED_IDS.chunkEnId,
            documentId: SEED_IDS.documentId,
            knowledgeSpaceId: SEED_IDS.spaceId,
            ownerUserId: SEED_IDS.userId,
            embeddingProvider: 'openai',
            embeddingModel: 'text-embedding-3-small',
            embedding: buildDeterministicVector(0),
          },
          {
            id: SEED_IDS.embeddingArId,
            chunkId: SEED_IDS.chunkArId,
            documentId: SEED_IDS.documentId,
            knowledgeSpaceId: SEED_IDS.spaceId,
            ownerUserId: SEED_IDS.userId,
            embeddingProvider: 'openai',
            embeddingModel: 'text-embedding-3-small',
            embedding: buildDeterministicVector(2),
          },
        ])
        .onConflictDoNothing();
    });
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const connectionString =
    process.env['DATABASE_URL'] ??
    'postgresql://aicompanion:aicompanion_local_dev@localhost:5432/ai_companion';

  seedLocalDatabase(connectionString)
    .then(() => {
      process.stdout.write('Local database seeded idempotently.\n');
    })
    .catch((err: unknown) => {
      console.error('Database seed failed:', err);
      process.exitCode = 1;
    });
}
