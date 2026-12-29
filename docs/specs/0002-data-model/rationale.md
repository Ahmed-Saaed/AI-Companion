# 0002. Rationale: Full MVP PostgreSQL and pgvector data model with Drizzle ORM

## Context

AI Companion stores deeply relational, private user knowledge across five planned delivery slices: Better Auth identities, encrypted Bring Your Own Key (BYOK) credentials, private knowledge spaces locked to an embedding model, uploaded books and notes with `1536` dimension `pgvector` embeddings and bilingual English and Arabic full text search, cited streaming conversations, chapter takeaways, FSRS spaced repetition flashcards, Google Play quota bundles and usage ledgers, and transactional background jobs for ingestion and `24` hour hard deletion.

Designing this data model faces four real constraints:
1. **Strict multi tenant privacy**: one user must never read, search, or cite another user's chunks, messages, or flashcards, even under bugs in complex hybrid vector and lexical queries or child table inserts.
2. **Dual mode AI and financial safety**: managed paid accounts have a hard `\$0.75` wholesale AI ceiling and verified Google Play top up bundles (including refund revocations), while Free BYOK users bring their own Google Gemini or OpenAI keys that cannot mix vector spaces inside the same knowledge space or wipe existing citations during a reindex.
3. **Bilingual English and Arabic retrieval**: Arabic text includes diacritics (tashkeel), tatweel, and letter variants (`أ/إ/آ`, `ى/ي`, `ة/ه`) that standard PostgreSQL full text dictionaries miss unless normalized consistently before indexing and querying, while English text still benefits from English stemming.
4. **Explicit deletion and background durability**: deleting a book, space, or account must hide data immediately and guarantee auditable cleanup of Cloudflare R2 files, vector chunks, and Redis streams within `24` hours without silent SQL cascades hiding failed storage deletes or `RESTRICT` foreign keys deadlocking final account removal.

If these structural boundaries are left undecided until Slice 1 or Slice 5, early tables will lack composite tenant foreign keys, citation safe embedding isolation, reservation safe microdollar balances, or detached purge auditing, forcing painful data migrations right in the middle of feature delivery.

## Options considered

### Option 1: Full five slice Drizzle schema (`25` tables) in modular foundation migrations with composite tenant FKs, separated embeddings, and reservation safe ledgers

Author all `25` tables (`4` Better Auth tables plus `21` domain tables) across seven modular Drizzle schema files (`auth`, `spaces`, `documents`, `chat`, `memory`, `billing`, `jobs`), declare custom `tsvector` and partial HNSW indexes directly in Drizzle TypeScript, ship `0000_enable_pgvector.sql` + `0001_init_schema.sql`, and expose `@Global()` `DatabaseModule` (`DRIZZLE_DB`, `withTransaction`, `mapPgError`, `/ready` database check) plus `db:seed`.

**Pros**:
- Every upcoming Tracer Bullet slice builds on stable composite foreign keys, indexes, and constraints without breaking table rewrites.
- Separating `document_chunk_embeddings` from immutable `document_chunks` lets users reindex a space from OpenAI to Gemini BYOK atomically without deleting historical chat or takeaway citations.
- Append only `usage_ledger` and `quota_grants` (with `grant` and `revoke` entries) paired with pre flight `managed_micro_usd_reserved` holds prevent concurrent wholesale AI overspending and duplicate Google Play credits.
- Separate `takeaways`, `flashcards`, `flashcard_reviews`, and `saved_items` tables keep FSRS math and citation foreign keys strongly typed.

**Cons**:
- Creates tables for Slices 3 through 5 before their endpoints exist, meaning any late product pivot in takeaways or flashcards requires an additive follow up migration.
- Separating `document_chunk_embeddings` adds one join on hybrid retrieval compared to inline vectors on `document_chunks`.

### Option 2: Minimal Slice 1 schema now, adding Slice 2 through 5 tables in later migrations

Create only Better Auth tables, `knowledge_spaces`, `documents`, `document_chunks`, `conversations`, `messages`, `message_citations`, and `outbox_jobs` in Foundation 3, deferring `takeaways`, `flashcards`, `saved_items`, `quota_balances`, `quota_grants`, `usage_ledger`, and `deletion_jobs` until their respective slices.

**Pros**:
- Smaller initial migration and fewer unused tables during Slice 1 development.
- Schema for Slices 4 and 5 can be tuned right when those UI screens are designed.

**Cons**:
- Risks breaking retrofits when Slice 5 adds composite tenant foreign keys, `quota_balances` reservations, and `deletion_jobs` constraints across already populated Slice 1 tables.
- Breaks the Foundation 3 scope goal of validating that the full cross slice data model migrates and connects cleanly before feature implementation begins.

### Option 3: Polymorphic JSONB knowledge artifacts with inline vectors, full `ON DELETE CASCADE`, and Postgres RLS from day one

Collapse `takeaways`, `saved_items`, and `flashcards` into one polymorphic `knowledge_items` table with JSONB payloads, store vectors inline on `document_chunks`, put `ON DELETE CASCADE` on all parent foreign keys, and enforce PostgreSQL Row Level Security (RLS) policies on every table using `SET LOCAL` per transaction.

**Pros**:
- Fewer total tables to maintain in Drizzle.
- Database level RLS adds an extra tenant barrier even if an application query forgets `owner_user_id`.

**Cons**:
- JSONB payloads lose foreign key integrity for citations and complicate indexed FSRS `due_at` queries.
- Storing vectors inline forces deleting or mutating chunks during a BYOK reindex, risking broken citations or mixed vectors mid reindex.
- Blind `ON DELETE CASCADE` on `documents` or `knowledge_spaces` can silently wipe database rows before the worker deletes the backing R2 files, leaving orphaned private books in object storage.
- Requiring `SET LOCAL` on every single query adds friction with Neon PgBouncer transaction pooling and background worker sweeps during early MVP delivery.

## Rationale

Option 1 directly resolves all four forces from Context while staying boring and maintainable. Building the full `25` table schema in one modular Drizzle foundation aligns with your scope goal for Foundation 3 and prevents costly mid project refactors when quotas, FSRS flashcards, and `24` hour deletion purges arrive in Slices 4 and 5.

Separating `document_chunk_embeddings` from `document_chunks` solves a classic RAG reindexing bug: when a user switches a space from managed OpenAI to a free Gemini BYOK key, new embeddings are written alongside existing ones while `document_chunks` stays untouched, so `message_citations` and `takeaway_citations` never vanish and the space swaps embedding models in one atomic update. Combining `to_tsvector('arabic', normalized_content)` with `to_tsvector('english', content)` in a Drizzle declared `STORED` generated column gives real English stemming alongside Arabic diacritic normalization without duplicate `simple` tokens or `drizzle-kit` schema drift.

Finally, pairing `ON DELETE RESTRICT` on top level parents with a detached `deletion_jobs` audit table (no FK to `user.id`), worker fenced `outbox_jobs` (`FOR UPDATE SKIP LOCKED`, `locked_by`, `60` second `locked_until` lease), and pre flight `managed_micro_usd_reserved` quota holds prevents orphaned R2 files, account deletion deadlocks, zombie worker overwrites, and concurrent AI overspending. Deferring PostgreSQL RLS to a post MVP hardening pass keeps Neon pooled connections straightforward now, while denormalized `owner_user_id` columns, composite foreign keys, and Slice 1 horizontal privilege tests keep tenant boundaries airtight.
