# 0009. Bilingual semantic search

**Date**: 2026-12-30
**Status**: Accepted

## Summary

This spec defines bilingual semantic search for English and Arabic inside a user's private knowledge space. Users can search across books and notes by meaning (concept search) or exact words, filter by source format or specific document, and inspect or jump straight to the matching chapter and page without loading full books into memory. The design reuses your existing PostgreSQL `pgvector` and bilingual full text search tables with zero database migrations, adds a short Redis cache for query vectors, and gracefully falls back to exact text search if the embedding provider times out.

## Requirements

**User stories**:
- As a reader with English and Arabic books and notes in a space, I want to search by concept or exact term so that I can find relevant passages even when I do not remember the exact wording.
- As a reader verifying a search hit, I want to inspect the full passage with its book, chapter, and page provenance, jump straight to that spot in the source document, save it as a bookmark, or ask about it in chat.
- As a reader with a large library, I want to narrow search results to books, notes, or specific documents without triggering extra embedding charges on every filter tap.

**Acceptance criteria**:
- **AC-1**: Shared Zod contracts in `@ai-companion/shared` define `SEARCH_CONFIG`, search modes (`hybrid`, `exact`), match types (`both`, `semantic`, `exact`), `searchSpaceRequestSchema`, `searchSpaceResponseSchema`, `searchHitDtoSchema`, `searchHighlightRangeSchema`, and additive `aroundOrdinal` and `beforeOrdinal` support on `listDocumentChunksQuerySchema` and `listDocumentChunksResponseSchema`.
- **AC-2**: `POST /v1/spaces/:spaceId/search` requires authentication, verifies space ownership (returning `404 SPACE_NOT_FOUND` for missing or unowned spaces), allows searching archived spaces (read only), enforces per user throttling (`30` requests per minute), validates trimmed queries between `2` and `500` characters, and searches only `status = 'indexed'` documents owned by the caller in that space.
- **AC-3**: `Hybrid` mode runs semantic vector search (using literal `embedding_model` SQL branches against the partial HNSW indexes with `SET LOCAL hnsw.iterative_scan = relaxed_order` and a cosine distance relevance ceiling) fused with bilingual Arabic and English full text search via Reciprocal Rank Fusion (`k = 60`), while `Exact` mode runs only bilingual full text search with zero embedding API calls. Both modes support optional `AND` intersected filtering by non empty `formats` (`book` mapped to `pdf`/`epub`, `note` mapped to `txt`/`md`) and non empty `documentIds` (max `25`, deduplicated in SQL).
- **AC-4**: Each search hit returns book or note title (`COALESCE(title, original_filename)`), `documentFormat`, `chunkId`, `ordinal`, `sectionPath`, `pageNumber`, `pageEnd`, `chapterTitle`, `matchType` (`both`, `semantic`, `exact`), full chunk `content`, and a focused excerpt (~`280` characters) with UTF 16 highlight ranges (`start`, `end`) accurately mapped back to original text across Arabic diacritic, Alef, Teh Marbuta, Alef Maksura, NFKC, and whitespace variants.
- **AC-5**: Hybrid query embeddings are cached in Redis for `5` minutes keyed by `SHA 256` of `embeddingModel` and lowercased normalized query text (never storing raw query text in Redis; bypassing cleanly when `REDIS_CLIENT` is `null` and failing open on `250 ms` Redis errors). Uncached `live` embedding calls record token usage (with a `Math.max(1, Math.ceil(len / 4))` fallback when Gemini returns `0` tokens) in `usage_ledger` under operation `embedding` using a fresh UUIDv7 idempotency key. Missing BYOK keys return `409 BYOK_KEY_REQUIRED`, while runtime embedding provider timeouts, network errors, or `5xx` errors degrade cleanly to `exact` lexical search with `degradedToExact: true` and `queryModeUsed: 'exact'`.
- **AC-6**: `GET /v1/spaces/:spaceId/documents/:documentId/chunks` supports optional `aroundOrdinal` (returning a bounded window centered on that chunk without loading preceding chunks, mutually exclusive with `afterOrdinal` and `beforeOrdinal`) and `beforeOrdinal` (loading earlier chunks upward), returning `hasPrevious` and `prevBeforeOrdinal` alongside existing `nextAfterOrdinal` across all cursor modes so existing callers stay backward compatible.
- **AC-7**: Mobile provides a dedicated bilingual (English LTR and Arabic RTL) Space Search screen opened from the space screen, with explicit submit (no keystroke search), Hybrid/Exact toggle, format and paginated document filter chips (`Load more` via `nextCursor`), local `expo-sqlite` recent queries (`10` max per `(userId, spaceId)`, wiped via `performLocalSessionWipe()` on sign out, `401`, or `403 ACCOUNT_DELETING`), and calm states for empty space, still indexing space, zero results, offline, and degraded exact fallback.
- **AC-8**: Tapping a search hit opens a Passage Inspector bottom sheet showing the full chunk text and provenance with actions to **Jump to source** (opening Document Detail directly around `aroundOrdinal` with `highlightChunkId` highlighted, or a calm notice if absent after reindexing), **Save bookmark** (calling `POST /v1/saved-items` with `{ sourceChunkId, title }`), and **Ask in chat** (hidden on archived spaces; appends a passage prompt below any existing unsent `:new` draft without overwriting it and navigates to `/spaces/${spaceId}/chat?newChat=1` without auto sending).
- **AC-9**: Automated unit, PostgreSQL integration, and bilingual evaluation tests (`search-eval-v1.json` covering English concept, Arabic concept, exact phrase, Arabic diacritic and Alef variants, irrelevant query noise rejection, plus deterministic fixture vector unit tests for cross lingual RRF and an optional live provider script for live cross lingual EN to AR and AR to EN recall) pass in CI, `why` comments explain ranking, normalization highlighting, and caching choices, and `docs/learning/10-semantic-search-question-bank.md` is written with collapsible self quiz answers.

## Decision

**Chosen option**: Option 1: Extend the existing PostgreSQL hybrid retrieval engine with search modes, Arabic aware excerpt highlighting, Redis query vector caching, and a dedicated mobile Search screen.

We will build bilingual semantic search directly on `PostgresHybridRetrievalAdapter` and the existing indexed PostgreSQL schema with zero database migrations, shared AI credential resolution extracted from `ChatService`, pure TypeScript excerpt highlighting, a `5` minute hashed Redis query vector cache, and an additive `aroundOrdinal` chunk window for memory safe source jumps.

**Implementation skills**: `nestjs-feature` (`nestjs/agent-skills`, `.agents/skills/nestjs-feature/`) · `neon-drizzle` (`neondatabase/ai-rules`, `.agents/skills/neon-drizzle/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`) · `i18next-localization` (`i18next`, `.agents/skills/i18next-localization/`) · `maestro-mobile-testing` (`tovimx/maestro-mobile-testing-skill`, `.agents/skills/maestro-mobile-testing/`)

## Rationale

Reasoning, options considered, and tradeoffs: see [rationale.md](rationale.md).

## Feature design

### Data model sketch

No new PostgreSQL tables or SQL migrations are needed. Search reads existing tenant scoped tables, records uncached `live` hybrid query embedding tokens in `usage_ledger`, and stores recent mobile queries locally in `expo-sqlite`.

| Store / Entity | Key | Columns or Fields Used | Relationships & Constraints |
|---|---|---|---|
| `knowledge_spaces` (PostgreSQL, read) | `id` (UUID PK) | `id`, `owner_user_id`, `embedding_provider`, `embedding_model`, `archived_at` | `1:N` with `documents`; ownership enforced on every request |
| `documents` (PostgreSQL, read) | `id` (UUID PK) | `id`, `knowledge_space_id`, `owner_user_id`, `title`, `original_filename`, `format` (`txt`, `md`, `pdf`, `epub`), `status`, `language` | `N:1` to `knowledge_spaces`; only `status = 'indexed'` rows are searchable; non terminal states (`uploaded`, `queued`, `extracting`, `chunking`, `embedding`) feed `processingDocumentCount` |
| `document_chunks` (PostgreSQL, read) | `id` (UUID PK) | `id`, `document_id`, `knowledge_space_id`, `owner_user_id`, `ordinal`, `content`, `normalized_content`, `search_vector` (GIN `tsvector`), `page_number`, `section_path`, `metadata` (`pageEnd`, `chapterTitle`) | Composite tenant FK `(document_id, knowledge_space_id, owner_user_id)`; unique `(document_id, ordinal)` enables fast `aroundOrdinal` and `beforeOrdinal` range scans |
| `document_chunk_embeddings` (PostgreSQL, read) | `id` (UUID PK), unique `(chunk_id, embedding_model)` | `chunk_id`, `document_id`, `knowledge_space_id`, `owner_user_id`, `embedding_model`, `embedding` (`vector(1536)`) | Partial HNSW cosine indexes per `embedding_model` queried with literal SQL branches |
| `usage_ledger` (PostgreSQL, write) | `id` (UUIDv7 PK), unique `idempotency_key` | `owner_user_id`, `operation` (`'embedding'`), `quota_mode`, `provider`, `model`, `reference_id` (`knowledgeSpaceId`), `input_tokens`, `output_tokens` (`0`), `estimated_micro_usd`, `idempotency_key` | Written only on uncached `live` hybrid query embedding calls (`idempotency_key = 'search-embed:<uuidv7>'` via `createEntityId()`, `.onConflictDoNothing()`); logged only in this slice (hard balance deduction ships in Feature 13) |
| `recent_searches` (`expo-sqlite` KV, mobile) | `search:recent:<userId>:<spaceId>` | JSON array of `{ query: string, mode: 'hybrid' \| 'exact', updatedAt: string }` | Max `10` deduplicated entries (deduplicated by lowercased normalized trimmed query + mode), newest first, wiped via `performLocalSessionWipe()` on sign out, `401`, or `403 ACCOUNT_DELETING` |

### Search configuration, retrieval, and chunk windowing rules

Add `SEARCH_CONFIG` in `@ai-companion/shared`:
- `minQueryLength: 2`, `maxQueryLength: 500`
- `defaultLimit: 20`, `maxLimit: 30`, `maxDocumentIdsFilter: 25`
- `semanticTopK: 40`, `lexicalTopK: 40`, `rrfK: 60`
- `maxSemanticDistance: 0.72` (cosine distance ceiling for `hybrid` semantic hits so unrelated queries return zero noise instead of random chunks; calibrated by `search-eval-v1.json`)
- `excerptMaxChars: 280`, `excerptContextBeforeChars: 80`
- `queryEmbeddingCacheTtlSeconds: 300` (`5` minutes)
- `queryEmbeddingCacheTimeoutMs: 250` (fail open per Redis operation)
- `embeddingTimeoutMs: 6000` (bounds hybrid embedding latency before graceful fallback to `exact`)
- `recentSearchesMaxPerSpace: 10`
- `chunkWindowDefaultLimit: 20`

Retrieval port parameterization (`VectorRetrievalPort.searchHybrid`):
- Make `queryVector1536` optional on `HybridRetrievalQuery` (required when `mode === 'hybrid'`, omitted when `mode === 'exact'`).
- Add optional `mode?: 'hybrid' | 'exact'` (default `'hybrid'`), `formatsFilter?: readonly SupportedSourceFormat[]`, `semanticTopK?: number` (default `RAG_CONFIG.semanticTopK` = `20`), `lexicalTopK?: number` (default `RAG_CONFIG.lexicalTopK` = `20`), `maxSemanticDistance?: number` (unset for chat, `SEARCH_CONFIG.maxSemanticDistance` for search), and `maxResults?: number` (default `RAG_CONFIG.maxContextChunks` = `8` for chat, `SEARCH_CONFIG.maxLimit` = `30` for search) so grounded chat behavior stays completely unchanged.
- Project `d.format AS document_format` and `dc.metadata->>'chapterTitle' AS chapter_title` onto `RetrievedChunkMatch`, plus `matchType: 'both' | 'semantic' | 'exact'`.
- **Hybrid mode**: runs semantic HNSW search (filtered by `semantic_distance <= maxSemanticDistance`) and bilingual FTS (`websearch_to_tsquery` for Arabic normalized query plus English raw query, with script separated sanitized `OR` fallback only when strict `AND` returns zero hits and the query contains no double quoted phrase), then merges with Reciprocal Rank Fusion (`1 / (60 + rank)`).
- **Exact mode**: skips embedding lookup and Redis cache completely, runs bilingual FTS (`websearch_to_tsquery` with phrase support when quoted, plus sanitized `OR` fallback only when strict `AND` returns zero hits and the query contains no double quoted phrase), and sets `matchType = 'exact'` on all hits.
- **Filters**: `filters.formats` and `filters.documentIds` combine with `AND` (intersection); both reject empty arrays (`[]`) via `.min(1)`; `documentIds` caps at `.max(25)` in Zod and is deduplicated before SQL binding.
- **Deterministic tie breaking**: `fusedRrfScore DESC`, then `semanticDistance ASC NULLS LAST`, then `lexicalRank ASC NULLS LAST`, then `chunkId ASC`.

Arabic aware excerpt and highlight builder (pure TypeScript in `apps/api/src/modules/search/search-excerpt.ts`):
- Walks `chunk.content` codepoint by codepoint (tracking each codepoint's UTF 16 `[origStart, origEnd)` span), applies `.normalize('NFKC')` per codepoint, strips Arabic diacritics `[\u064B-\u065F\u0670]` and tatweel `\u0640`, folds Alef variants `أ إ آ ٱ` to `ا`, Teh Marbuta `ة` to `ه`, and Alef Maksura `ى` to `ي`, lowercases ASCII, and collapses consecutive whitespace runs while preserving each normalized character's exact origin span in `chunk.content`.
- Finds query token matches (and exact quoted phrase spans when present) against the normalized string, maps each match back to exact UTF 16 `[start, end)` indices on the original `chunk.content` (expanding to include any trailing combining diacritic on the final matched letter so Arabic glyphs never break mid ligature), and merges overlapping or adjacent highlight spans.
- Centers an ~`280` character window around the densest match cluster (or the start of the chunk for pure conceptual semantic hits with no literal token overlap), snaps to word boundaries without splitting UTF 16 surrogate pairs, prefixes/suffixes with `...` when truncated, and adjusts highlight offsets relative to the returned `excerpt` string.

Memory safe chunk windowing math (`GET /v1/spaces/:spaceId/documents/:documentId/chunks`):
- `afterOrdinal`, `beforeOrdinal`, and `aroundOrdinal` are mutually exclusive (validated via `.superRefine`; supplying more than one returns `400 VALIDATION_ERROR`).
- **`aroundOrdinal` mode**: compute `start = Math.max(0, aroundOrdinal - Math.floor(limit / 2))`, query `ordinal >= start ORDER BY ordinal ASC LIMIT limit + 1`. If `items.length === 0` (for example `aroundOrdinal > maxOrdinal`), return `items: []`, `nextAfterOrdinal: null`, `hasPrevious: documentHasAnyChunk`, `prevBeforeOrdinal: null`. Otherwise slice to `limit`, set `nextAfterOrdinal = rows.length > limit ? items[items.length - 1].ordinal : null`, check `EXISTS (SELECT 1 FROM document_chunks WHERE document_id = ... AND ordinal < items[0].ordinal)` for `hasPrevious`, and set `prevBeforeOrdinal = hasPrevious ? items[0].ordinal : null`.
- **`beforeOrdinal` mode**: query `ordinal < beforeOrdinal ORDER BY ordinal DESC LIMIT limit + 1`, slice to `limit`, reverse to `ordinal ASC`, set `hasPrevious = rows.length > limit`, `prevBeforeOrdinal = hasPrevious ? items[0].ordinal : null`, and compute `nextAfterOrdinal` by checking `EXISTS (... AND ordinal > items[items.length - 1].ordinal)`.
- **Default / `afterOrdinal` mode**: existing query unchanged, additionally computing `hasPrevious` (`false` when `afterOrdinal === undefined`, else `EXISTS (... AND ordinal < items[0].ordinal)`) and `prevBeforeOrdinal = hasPrevious && items[0] ? items[0].ordinal : null`.

### API surface

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/v1/spaces/:spaceId/search` | `POST` | JSON body: `query: string` (2..500 trimmed, req), `mode: 'hybrid' \| 'exact'` (opt, default `'hybrid'`), `limit: number` (1..30, opt, default `20`), `filters: { formats?: ('book' \| 'note')[], documentIds?: uuid[] }` (opt, `.min(1)` each, `documentIds` max `25`) | `queryModeUsed: 'hybrid' \| 'exact'`, `degradedToExact: boolean`, `indexedDocumentCount: number`, `processingDocumentCount: number`, `totalReturned: number`, `results: SearchHitDto[]` | Authenticated owner (global `AuthGuard`), throttled `30/min` per user | `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 SPACE_NOT_FOUND`, `409 BYOK_KEY_REQUIRED`, `429 RATE_LIMITED` |
| `/v1/spaces/:spaceId/documents/:documentId/chunks` | `GET` | Query: `limit: number` (1..50, default `20`), optional `afterOrdinal` OR `beforeOrdinal` OR `aroundOrdinal` (mutually exclusive non negative integers) | `items: DocumentChunkPreviewDto[]`, `nextAfterOrdinal: number \| null`, `prevBeforeOrdinal: number \| null`, `hasPrevious: boolean` | Authenticated owner (global `AuthGuard`) | `400 VALIDATION_ERROR` (if multiple cursor params supplied), `401 UNAUTHORIZED`, `404 DOCUMENT_NOT_FOUND` |

Each `SearchHitDto` contains:
- `chunkId`, `documentId`, `documentTitle`, `documentFormat` (`txt` | `md` | `pdf` | `epub`), `ordinal`, `sectionPath`, `pageNumber`, `pageEnd`, `chapterTitle`, `matchType` (`both` | `semantic` | `exact`), `excerpt`, `highlights` (`Array<{ start: number; end: number }>`), and `content` (full chunk text for immediate Passage Inspector rendering).

### Value sourcing

| Action | Value produced or displayed | Source |
|---|---|---|
| Execute space search | `ownerUserId` | `AuthenticatedUser.userId` from global `AuthGuard` (Spec 0004) |
| Execute space search | `embeddingProvider`, `embeddingModel`, `archivedAt` | `knowledge_spaces` queried by `(spaceId, ownerUserId)` |
| Execute space search | `ResolvedAiCredential`, `quotaMode` (`'managed' \| 'byok'`) | Shared `AiCredentialResolverService` (extracted from `ChatService.resolveCredentials`); returns `'byok'` when a matching active BYOK key is used, `'managed'` otherwise, or throws `409 BYOK_KEY_REQUIRED` in `live` mode when a required BYOK key is missing |
| Execute space search | `indexedDocumentCount`, `processingDocumentCount` | Aggregate `COUNT(*) FILTER (WHERE status = 'indexed')` and `COUNT(*) FILTER (WHERE status IN ('uploaded','queued','extracting','chunking','embedding'))` on `documents` for `(spaceId, ownerUserId)` |
| Execute space search | `formats` filter (`book` vs `note`) | Input `filters.formats` mapped deterministically: `'book' -> ['pdf', 'epub']`, `'note' -> ['txt', 'md']`; intersected with `filters.documentIds` via `AND` |
| Execute space search | `queryVector1536` | Redis cache `search:qvec:<sha256(embeddingModel + ':' + normalizeArabicSearchText(rawQueryText).toLowerCase())>` (`5` min TTL, `250 ms` fail open timeout, bypassed when `REDIS_CLIENT === null`), else `EmbeddingProviderPort.embedBatch({ credential, model, purpose: 'query', texts: [rawQueryText], signal })` with `6000 ms` `AbortSignal.timeout` |
| Record embedding usage | `inputTokens`, `estimatedMicroUsd`, `idempotencyKey` | `embedBatch` `inputTokens` (fallback `Math.max(1, Math.ceil(rawQueryText.length / 4))` when `0` on Gemini), `estimateUsageMicroUsd` from `chat.pricing.ts`, and `search-embed:${createEntityId()}` (`usage_ledger` skipped in `AI_PROVIDER_MODE=stub`, `exact` mode, and Redis cache hits) |
| Execute space search | `degradedToExact`, `queryModeUsed` | Set to `true` and `'exact'` when requested `mode === 'hybrid'` and `embedBatch` times out, fails on network, or returns a `5xx` error; otherwise `false` and requested `mode` |
| Render search result card | `documentTitle`, `documentFormat`, `sectionPath`, `pageNumber`, `pageEnd`, `chapterTitle` | `COALESCE(d.title, d.original_filename)`, `d.format`, `dc.section_path`, `dc.page_number`, `dc.metadata->>'pageEnd'`, `dc.metadata->>'chapterTitle'` |
| Render search result card | `excerpt`, `highlights` | Derived in `buildSearchExcerpt(dc.content, rawQueryText, normalizedQueryText)` using codepoint tracked NFKC and Arabic normalized UTF 16 offset mapping |
| Render search result card | `matchType` badge (`Both`, `Concept`, `Exact`) | Derived in `fuseHybridRetrievalResults` from presence in semantic vs lexical hit sets |
| Open Passage Inspector sheet | Full passage `content` and provenance | Already present on `SearchHitDto` from `POST /v1/spaces/:spaceId/search` (zero extra network fetch) |
| Tap Jump to source | Surrounding chunks + target highlight | `router.push('/spaces/${spaceId}/documents/${documentId}?aroundOrdinal=${ordinal}&highlightChunkId=${chunkId}')` calling `GET /v1/spaces/:spaceId/documents/:documentId/chunks?aroundOrdinal=${ordinal}` (shows calm notice if `highlightChunkId` is absent after reindexing) |
| Tap Save bookmark | Saved item creation | Existing `POST /v1/saved-items` (`{ sourceChunkId: hit.chunkId, title: hit.documentTitle }`) from Spec 0008 |
| Tap Ask in chat | Prefilled chat draft on fresh thread | Hidden when `space.archivedAt != null`; otherwise appends a short bilingual prompt referencing `documentTitle` and `sectionPath`/`pageNumber` below any existing unsent `(userId, spaceId, null)` draft and navigates to `/spaces/${spaceId}/chat?newChat=1` (never auto sends, never overwrites unsent text) |
| Render filter chips (documents) | Indexed documents list for picker | Existing `GET /v1/spaces/:spaceId/documents?status=indexed&limit=50` with a **Load more** button using `nextCursor` when more than `50` indexed documents exist |
| Render recent searches | Last `10` recent queries | Local `expo-sqlite` KV key `search:recent:<userId>:<spaceId>`, cleared by `clearAllRecentSearches()` inside `performLocalSessionWipe()` |

### Key invariants

- **Tenant and status isolation**: Every SQL branch (semantic HNSW, strict lexical FTS, fallback OR lexical FTS, and document count aggregation) filters by `owner_user_id = $userId`, `knowledge_space_id = $spaceId`, and `d.status = 'indexed'`. Documents in `failed`, `deleting`, `deleted`, or still processing states never appear in search results.
- **Partial HNSW index compatibility**: Semantic queries always dispatch through literal `embedding_model = 'text-embedding-3-small'` or `'gemini-embedding-001'` SQL branches inside a transaction running `SET LOCAL hnsw.iterative_scan = relaxed_order`.
- **Zero raw query leakage**: Raw user queries, chunk contents, and excerpts are never logged in `nestjs-pino` logs and never stored in Redis keys or values (Redis stores only a `SHA 256` hash key and the 1536 float vector).
- **Zero embedding cost in Exact mode and cache hits**: `Exact` mode and Redis vector cache hits never invoke `EmbeddingProviderPort.embedBatch` and never write a `usage_ledger` row.
- **Redis fail open resilience**: Redis unavailability never blocks search (cache operations time out at `250 ms` and fail open to `EmbeddingProviderPort`, and `RedisOrMemoryThrottlerStorage.increment` catches Redis errors and falls back to its in memory counter).
- **UTF 16 and RTL safety**: Highlight ranges `[start, end)` are guaranteed within `0 <= start < end <= excerpt.length`, never overlap, never split surrogate pairs or Arabic combining diacritics, and UI labels wrap mixed script titles in Unicode bidi isolation (`isolateBidi`).
- **Memory bounded source jumping**: `aroundOrdinal` returns at most `limit` (`<= 50`) chunks centered on the requested ordinal; mobile never fetches chunks `0..ordinal-1` to reach a deep passage.
- **Client cache hygiene**: Local `expo-sqlite` recent searches are scoped by `(userId, spaceId)` and wiped via `performLocalSessionWipe()` on sign out, `401`, or `403 ACCOUNT_DELETING`.

### Security model

- **Authentication**: Global `AuthGuard` enforces valid Better Auth session cookies on both `/v1/spaces/:spaceId/search` and `/v1/spaces/:spaceId/documents/:documentId/chunks`.
- **Authorization & non enumeration**: `SearchService` verifies `(spaceId, currentUser.userId)` in `knowledge_spaces` before running any retrieval or embedding call; missing or another user's space returns `404 SPACE_NOT_FOUND`. Any `filters.documentIds` passed by the caller are intersected with `owner_user_id = currentUser.userId AND knowledge_space_id = spaceId AND status = 'indexed'` in SQL so unowned document IDs simply return zero hits without leaking existence.
- **Rate limiting**: `POST /v1/spaces/:spaceId/search` is guarded by `@Throttle({ default: { limit: 30, ttl: 60_000 } })` through `UserAwareThrottlerGuard` to cap embedding API abuse.
- **Untrusted content boundary**: Chunk text and excerpts are treated as untrusted user data; highlights are rendered via native React Native `<Text>` slices from validated integer offsets, never HTML or WebView rendering.

### Critical test scenarios

- **Happy path (bilingual hybrid + exact)**: Uploading English and Arabic notes/books and searching by concept in English, concept in Arabic, and exact quoted phrase returns ranked hits with accurate `documentTitle`, `sectionPath`, `pageNumber`, `matchType`, and valid highlight ranges, verifies **AC-1**, **AC-2**, **AC-3**, **AC-4**.
- **Arabic normalization and NFKC highlighting**: Searching `"الاسلام"` or `"معرفة"` highlights `"الإسلام"` and `"مَعْرِفَة"` (and handles Arabic presentation ligatures and collapsed whitespace) with exact UTF 16 offsets on the original chunk text, verifies **AC-4**, **AC-9**.
- **Redis cache, usage ledger, BYOK, and embedding failure fallback**: Repeating a hybrid query with different ASCII casing or a toggled `formats` filter reuses the cached vector (zero second `embedBatch` call, zero second `usage_ledger` row); uncached `live` calls write a UUIDv7 `idempotency_key` with Gemini token fallback; missing BYOK key returns `409 BYOK_KEY_REQUIRED`; runtime embedding timeout degrades cleanly to `exact` mode with `degradedToExact: true`; Redis outage fails open without `500`, verifies **AC-5**.
- **Memory safe Jump to source**: Calling `GET /v1/spaces/:spaceId/documents/:documentId/chunks?aroundOrdinal=42&limit=10` on a `60` chunk document returns `37..46` with `hasPrevious: true`, `prevBeforeOrdinal: 37`, and `nextAfterOrdinal: 46` (and `nextAfterOrdinal: null` when `46` is the final chunk), `beforeOrdinal=37&limit=10` returns `27..36` in `ASC` order, out of bounds `aroundOrdinal=999` returns `items: []`, and supplying multiple cursor params returns `400`, verifies **AC-6**.
- **Cross tenant and status isolation**: User B searching User A's space receives `404 SPACE_NOT_FOUND`; searching a space containing `deleting`, `failed`, or `extracting` documents excludes them and reports accurate `indexedDocumentCount` and `processingDocumentCount`, verifies **AC-2**, **AC-3**.
- **Mobile Search UX, Passage Inspector, Ask in chat, and recent search wipe**: Mobile renders bilingual English/Arabic Search screen, saves deduplicated recent searches in `expo-sqlite`, wipes them via `performLocalSessionWipe()` on sign out/`401`, saves bookmarks with `{ sourceChunkId, title }`, hides **Ask in chat** on archived spaces, appends to unsent `:new` draft with `?newChat=1` on active spaces, and jumps to `aroundOrdinal` in Document Detail, verifies **AC-7**, **AC-8**.
- **Bilingual evaluation suite**: Deterministic CI `search-eval-v1.json` passes English and Arabic concept recall@10 (`>= 0.90`), exact phrase precision (`= 1.0`), Arabic diacritic variant recall (`= 1.0`), irrelevant query rejection (`0` false positives above `maxSemanticDistance`), and fixture vector cross lingual RRF tests, while the optional live provider eval script validates live cross lingual EN to AR and AR to EN recall, verifies **AC-9**.

## Build plan

Ordered in Tracer Bullet vertical slices so the core search loop works end to end through shared contracts, PostgreSQL retrieval, API, and mobile before adding caching, filters, and deep source jumping:

1. **Shared contracts and retrieval port extensions**: Add `SEARCH_CONFIG`, search request/response/hit/highlight Zod schemas (with `.min(1)` on optional filter arrays), and additive `aroundOrdinal`/`beforeOrdinal`/`hasPrevious`/`prevBeforeOrdinal` chunk query schemas in `packages/shared`, and extend `VectorRetrievalPort` (`queryVector1536` optional for `exact`, parameterized `semanticTopK`/`lexicalTopK`/`maxResults`/`maxSemanticDistance`/`formatsFilter`/`mode`, plus `chapterTitle`, `documentFormat`, `matchType`), satisfies **AC-1**, **AC-3**, **AC-6**.
2. **Shared credential resolver, retrieval engine, excerpt highlighter, and SearchModule**: Extract `AiCredentialResolverService` from `ChatService`, extend `PostgresHybridRetrievalAdapter` (mode `hybrid`/`exact`, `AND` format/document filters, cosine distance ceiling, quoted query `OR` suppression, `lexicalRank` tie breaker, `chapterTitle` + `documentFormat` projection), implement codepoint tracked `buildSearchExcerpt`, implement fail open `RedisQueryEmbeddingCache` (`SHA 256` of lowercased normalized query, `5` min TTL, `250 ms` timeout) + `RedisOrMemoryThrottlerStorage` fail open + `usage_ledger` UUIDv7 recording (with Gemini token fallback) + `6000 ms` timeout fallback to `exact`, and wire `SearchModule` (`POST /v1/spaces/:spaceId/search` with `30/min` throttle), satisfies **AC-2**, **AC-3**, **AC-4**, **AC-5**.
3. **Memory safe chunk windowing in DocumentsModule**: Extend `DocumentsService.listDocumentChunks` to support `aroundOrdinal` and `beforeOrdinal` with exact `hasPrevious`, `prevBeforeOrdinal`, and `nextAfterOrdinal` boundary math while keeping existing `afterOrdinal` callers backward compatible, satisfies **AC-6**.
4. **Bilingual mobile Space Search screen, Passage Inspector, and Jump to source**: Add RTK Query `searchApi`, `recent-searches.store.ts` (`expo-sqlite` KV wired into `performLocalSessionWipe()`), bilingual `search.json` locales (`en`/`ar`), Space Search screen (`apps/mobile/src/app/(app)/spaces/[spaceId]/search.tsx`) with Hybrid/Exact toggle, format + paginated document filters, highlighted excerpt cards, Passage Inspector bottom sheet (Jump to source, Save bookmark via `{ sourceChunkId, title }`, Ask in chat via `?newChat=1` draft append, hidden on archived spaces), `newChat=1` handling in `ChatScreen`, and `aroundOrdinal` + `highlightChunkId` support in `NoteDetailScreen`, satisfies **AC-7**, **AC-8**.
5. **Bilingual evaluation suite, integration tests, and learning quiz**: Add unit tests for `buildSearchExcerpt` (diacritics, Alef, NFKC, whitespace), `PostgresHybridRetrievalAdapter` (including fixture vector cross lingual RRF), `SearchService` (cache hit, BYOK `409`, timeout fallback, Redis fail open, cross tenant `404`), `aroundOrdinal`/`beforeOrdinal` chunk windowing, mobile pure helpers, real PostgreSQL integration tests, deterministic CI `search-eval-v1.json` + optional live provider cross lingual eval script, and write `docs/learning/10-semantic-search-question-bank.md`, satisfies **AC-9**.

## Consequences

**Positive**:
- Zero new database migrations and zero new external vendors keep deployment, backups, and operational complexity low.
- Reusing the partial HNSW indexes and bilingual `search_vector` GIN index means every book and note already indexed in Slices 1 and 2 is immediately searchable with no reindexing.
- Caching query vectors in Redis for `5` minutes makes toggling format and book filters instant and free of extra embedding charges.
- Graceful fallback to `exact` mode and Redis fail open wrappers keep search working even during external embedding provider or cache outages.

**Negative / tradeoffs**:
- Pure typo tolerance (such as misspelled short words with no semantic match) is limited to PostgreSQL stemming and Arabic normalization because we deferred adding a `pg_trgm` trigram index.
- Search is scoped to one knowledge space at a time; searching across multiple spaces with mixed embedding models (OpenAI vs Gemini) is not supported in this slice.
- `maxSemanticDistance` (`0.72`) is a calibrated heuristic across OpenAI and Gemini embeddings; very abstract queries may occasionally fall just outside the threshold and require tuning via `search-eval-v1.json`.
- Live cross lingual English to Arabic and Arabic to English recall requires running the optional live provider eval script because the offline `StubEmbeddingAdapter` hashes surface tokens.

## Follow-up

- [ ] Calibrate `SEARCH_CONFIG.maxSemanticDistance` and cross lingual EN to AR / AR to EN recall against live OpenAI (`text-embedding-3-small`) and Gemini (`gemini-embedding-001`) models using the optional live eval script before public store launch.
- [ ] Revisit cross space search if users frequently ask to search across spaces that share the same embedding model.
