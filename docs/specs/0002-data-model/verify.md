# Verify: data model · spec 0002 · updated 2026-12-29
_Steps derived from spec 0002 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## Commands
- [x] `pnpm --filter @ai-companion/api db:migrate` against a PostgreSQL 17 database with `pgvector >= 0.8.0` -> enables `vector` extension (`0000`) and creates all `25` public tables, composite foreign keys, check constraints, GIN `search_vector` index, and both partial HNSW indexes (`0001`) idempotently with zero errors -> AC-1, AC-3
- [x] Inspect live PostgreSQL catalog (`pg_tables`, `pg_extension`, `pg_indexes`) -> confirms `vector` extension, `25` tables in `public`, `document_chunks_search_vector_gin_idx`, `document_chunk_embeddings_openai_hnsw_idx`, and `document_chunk_embeddings_gemini_hnsw_idx` exist -> AC-1, AC-3
- [x] Insert a child `document_chunks` row using User B's `owner_user_id` against User A's `(document_id, knowledge_space_id)` -> PostgreSQL rejects with SQLSTATE `23503` mapped by `mapPgError()` to `CONFLICT` -> AC-2, AC-8
- [x] Insert a bilingual English and Arabic chunk using `normalizeArabicSearchText(content)` for `normalized_content` -> PostgreSQL populates `search_vector` automatically and matches both diacritic free Arabic `plainto_tsquery('arabic', ...)` and English `plainto_tsquery('english', ...)` queries -> AC-3
- [x] Insert `gemini-embedding-001` vectors into `document_chunk_embeddings` alongside existing `text-embedding-3-small` vectors, update `knowledge_spaces.embedding_model`, and delete the old OpenAI embeddings -> all `message_citations` and `takeaway_citations` rows remain intact -> AC-3
- [x] Insert two `documents` rows with identical `(knowledge_space_id, content_hash)` -> both inserts succeed and querying `(knowledge_space_id, content_hash)` returns both rows -> AC-4
- [x] Attempt to set `quota_balances.managed_micro_usd_reserved` above `managed_micro_usd_remaining` -> PostgreSQL rejects with SQLSTATE `23514` mapped by `mapPgError()` to `QUOTA_EXCEEDED` (HTTP `402`); duplicate `quota_grants.purchase_token_hash` (`grant`) and duplicate `usage_ledger.idempotency_key` fail with `23505` mapped to `CONFLICT`, while a matching `revoke` row succeeds -> AC-5, AC-8
- [x] Run two concurrent `FOR UPDATE SKIP LOCKED` claims on `outbox_jobs`, expire `locked_until`, reclaim with a second worker, and attempt a fenced publish from the stale `locked_by` worker -> second concurrent claim gets `0` rows, reclaim succeeds, and stale worker update affects `0` rows -> AC-6
- [x] Attempt direct `DELETE` on `knowledge_spaces` while a document exists -> fails with `23503` (`ON DELETE RESTRICT`); run bottom up account purge deleting children then `user` -> `user` deletes cleanly while the detached `deletion_jobs` audit row remains `completed` -> AC-7
- [x] Run `pnpm --filter @ai-companion/api db:seed` twice against a non production database -> succeeds idempotently; calling `seedLocalDatabase(..., 'production')` rejects immediately -> AC-8
- [x] Call `GET /ready` in `ADAPTER_MODE=stub` and `ADAPTER_MODE=live` -> returns valid `readinessResponseSchema` with `checks.database = 'stub'` in stub mode and `'up'` in live mode (and HTTP `503` `'down'` if Postgres is unreachable) -> AC-8
- [x] Call `createEntityId()` twice in `@ai-companion/shared` -> returns distinct time ordered `UUIDv7` strings -> AC-8
- [x] Run `pnpm build && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test` -> all workspaces build, typecheck, lint, format, and pass tests cleanly -> AC-1, AC-8
- [x] Inspect schema files under `apps/api/src/infrastructure/database/schema/` and `docs/learning/03-data-model-question-bank.md` -> concise `why` comments explain every non obvious relation, constraint, microdollar unit, and index, and the question bank has collapsible answers -> AC-9

## Acceptance-criteria coverage
- AC-1 covered by migrations, catalog introspection, and build check
- AC-2 covered by cross tenant composite FK check
- AC-3 covered by catalog introspection, bilingual FTS check, and citation safe reindex check
- AC-4 covered by duplicate content hash check
- AC-5 covered by quota reservation headroom, duplicate grant, revoke, and idempotency key checks
- AC-6 covered by concurrent `SKIP LOCKED` claim, lease reclaim, and `locked_by` fencing check
- AC-7 covered by `ON DELETE RESTRICT` check and bottom up account purge keeping `deletion_jobs`
- AC-8 covered by `mapPgError()`, `db:seed` idempotency and production guard, `/ready` stub vs live checks, and `createEntityId()` UUIDv7 check
- AC-9 covered by schema `why` comments and `docs/learning/03-data-model-question-bank.md` inspection
