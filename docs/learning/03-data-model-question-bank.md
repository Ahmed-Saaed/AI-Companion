# Foundation 3: Data Model Question Bank

Use these questions to test your understanding of the PostgreSQL 17 and `pgvector` schema, tenancy boundaries, bilingual search, quota ledgers, and background job tables implemented in Spec 0002.

---

### 1. Why do domain tables use application generated `UUIDv7` keys while Better Auth tables keep `text` keys?
<details>
<summary>Show answer</summary>

`UUIDv7` embeds a millisecond timestamp in its leading bits, so new rows append sequentially to B tree primary key indexes instead of causing random page splits like `UUIDv4`. Generating the ID in Node.js (`createEntityId()`) before insert also lets `AesGcmEnvelopeKeyring` bind `userId:keyId:provider` into AES GCM authenticated data before saving `user_api_keys`. Better Auth v1.x expects default `text` primary keys on `user`, `session`, `account`, and `verification`, so keeping `text` there avoids adapter overrides.

</details>

---

### 2. Why do child tables carry a denormalized `owner_user_id` column and composite foreign keys like `(document_id, knowledge_space_id, owner_user_id)`?
<details>
<summary>Show answer</summary>

Denormalizing `owner_user_id` with leading composite indexes lets every query filter by tenant directly in its `WHERE` clause without multi table joins. Pairing that with composite foreign keys (referencing `UNIQUE (id, owner_user_id)` or `UNIQUE (id, knowledge_space_id, owner_user_id)` on the parent) guarantees PostgreSQL itself rejects any bug that tries to attach User B's chunk, message, or citation to User A's document or space.

</details>

---

### 3. Why are `document_chunk_embeddings` stored in a separate table from `document_chunks`?
<details>
<summary>Show answer</summary>

Because switching a knowledge space between OpenAI (`text-embedding-3-small`) and Google Gemini (`gemini-embedding-001`) requires generating new vectors for every chunk. Keeping immutable text chunks in `document_chunks` and swappable `vector(1536)` rows in `document_chunk_embeddings` lets the reindex worker write new vectors alongside old ones, flip `knowledge_spaces.embedding_model` atomically once finished, and delete the old vectors without touching a single `message_citations` or `takeaway_citations` row.

</details>

---

### 4. Why does `document_chunk_embeddings` define two partial HNSW indexes instead of one global HNSW index, and why must retrieval set `hnsw.iterative_scan = relaxed_order`?
<details>
<summary>Show answer</summary>

OpenAI and Gemini embeddings live in completely different geometric vector spaces even though both have `1536` dimensions. Partial HNSW indexes (`WHERE embedding_model = 'text-embedding-3-small'` and `WHERE embedding_model = 'gemini-embedding-001'`) keep the two vector graphs isolated so cosine search never traverses incompatible neighbors. Because retrieval also filters by `owner_user_id` and `knowledge_space_id`, setting `SET LOCAL hnsw.iterative_scan = relaxed_order` in `pgvector >= 0.8.0` allows the index scan to continue searching beyond the initial candidate list instead of starving small spaces of results.

</details>

---

### 5. How does `document_chunks.search_vector` support both Arabic and English full text search cleanly?
<details>
<summary>Show answer</summary>

Before inserting a chunk, application code runs `normalizeArabicSearchText(content)` to strip tashkeel diacritics and tatweel and unify alef, alef maqsura, and taa marbuta variants into `normalized_content`. PostgreSQL then maintains a `STORED` generated `tsvector` column combining `setweight(to_tsvector('arabic', normalized_content), 'A')` and `setweight(to_tsvector('english', content), 'B')` backed by a single GIN index, giving fast bilingual lexical recall with zero runtime tokenization overhead.

</details>

---

### 6. Why is `(knowledge_space_id, content_hash)` on `documents` a non unique index instead of a unique constraint?
<details>
<summary>Show answer</summary>

A non unique index makes duplicate upload detection fast so the API and mobile app can warn the user that an identical file already exists in the space, while still letting the user intentionally keep a separate copy without silently merging files or failing with an unexpected conflict.

</details>

---

### 7. How do `quota_balances`, `quota_grants`, and `usage_ledger` prevent concurrent AI overspending and duplicate Google Play credits?
<details>
<summary>Show answer</summary>

`quota_balances` stores managed balance in integer microdollars (`1_000_000` equals `\$1.00`, avoiding float rounding) and enforces `CHECK (managed_micro_usd_remaining >= managed_micro_usd_reserved)` in PostgreSQL. Before calling OpenAI, a short `SELECT ... FOR UPDATE` transaction reserves the worst case estimate into `managed_micro_usd_reserved`; the LLM call runs outside any transaction; and a settlement transaction writes the exact cost to `usage_ledger` (deduplicated by `UNIQUE (idempotency_key)`) and releases the reservation. `quota_grants` uses a partial unique index on `(purchase_token_hash, entry_type) WHERE purchase_token_hash IS NOT NULL` so replayed Google Play receipts can never double credit a user while still allowing a separate `revoke` entry on refund.

</details>

---

### 8. How does `outbox_jobs` stay safe under multiple worker instances, worker crashes, and BullMQ key rules?
<details>
<summary>Show answer</summary>

Workers claim pending rows inside a short transaction using `FOR UPDATE SKIP LOCKED`, which prevents two workers from leasing the same row concurrently. Split partial indexes on `pending(available_at)` and `leased(locked_until)` keep both normal polling and stale lease recovery fast. Setting `locked_by` as a fencing token and checking `WHERE id = $1 AND locked_by = $2` on publish stops a stalled worker from overwriting a job that another worker already reclaimed. Finally, a `CHECK (position(':' in deduplication_job_id) = 0)` constraint enforces BullMQ's rule against colons in custom job IDs.

</details>

---

### 9. Why do top level parents use `ON DELETE RESTRICT` while `deletion_jobs` has no foreign key to `user.id`?
<details>
<summary>Show answer</summary>

`ON DELETE RESTRICT` on `user_profiles`, `knowledge_spaces`, `documents`, and `conversations` prevents an accidental SQL `DELETE` from silently cascading away database rows while leaving private files orphaned in Cloudflare R2 or stale entries in Redis. Instead, the deletion worker follows an explicit bottom up purge order (R2 objects, vectors, caches, child tables, then parent rows). Keeping `deletion_jobs.owner_user_id` detached from `user.id` lets the `24` hour compliance audit record survive final account deletion without causing a `RESTRICT` deadlock.

</details>

---

### 10. Why does `mapPgError()` unwrap `err.cause` instead of reading `err.code` directly?
<details>
<summary>Show answer</summary>

Drizzle ORM wraps `node-postgres` `DatabaseError` instances inside `DrizzleQueryError`, placing the PostgreSQL SQLSTATE (`23505` unique, `23514` check, `23503` foreign key) and constraint name on `err.cause`. Walking `err.cause` translates database constraint violations into typed `ApiErrorEnvelope` exceptions (`CONFLICT`, `QUOTA_EXCEEDED`, `VALIDATION_ERROR`) cleanly without pre check race conditions or raw SQL leaks.

</details>
