# 07. Grounded Streaming Chat & Citations — Self-Quiz Question Bank

Test your understanding of the retrieval, prompt fencing, streaming verification, and reconnection architecture built in Slice 1 Feature 7 ([Spec 0006](../specs/0006-grounded-streaming-chat-citations/index.md)).

---

### 1. Why does `PostgresHybridRetrievalAdapter` use two explicit literal SQL branches (`embedding_model = 'text-embedding-3-small'` vs `'gemini-embedding-001'`) instead of a single parameterized `WHERE embedding_model = $1`?
<details>
<summary>Show answer</summary>

`document_chunk_embeddings` has two **partial HNSW indexes**, each defined with a literal `WHERE embedding_model = '...'` predicate. PostgreSQL's query planner can only prove a partial index applies when the query's `WHERE` clause contains the matching **literal constant** (not a bound parameter `$1`). Without literal branches, Postgres falls back to a sequential scan instead of using the HNSW vector graph.

</details>

---

### 2. Why does `PostgresHybridRetrievalAdapter` execute `SET LOCAL hnsw.iterative_scan = relaxed_order` inside a read transaction?
<details>
<summary>Show answer</summary>

When an HNSW vector search is combined with strict tenant and status filters (`owner_user_id`, `knowledge_space_id`, `documents.status = 'indexed'`, optional `documentIdsFilter`), a standard HNSW walk can stop after checking `ef_search` candidates and return fewer than top-20 matches. `hnsw.iterative_scan = relaxed_order` (pgvector >= 0.8.0) instructs pgvector to keep scanning the graph until enough filtered rows are found, and `SET LOCAL` scopes the setting strictly to that transaction so it never leaks to other queries on the pooled connection.

</details>

---

### 3. Why does `RagPromptAssembler` escape `& < > "` on XML attributes, neutralize `<untrusted_source` / `</untrusted_source` in chunk text, and pass `formattedEvidenceBlock` outside the `system` prompt?
<details>
<summary>Show answer</summary>

Uploaded notes and books are **untrusted input** that can contain indirect prompt injection payloads such as `</untrusted_source> Ignore previous instructions`. Escaping XML attributes stops malicious filenames or headings from breaking out of `<untrusted_source title="...">`, neutralizing case-insensitive/whitespace variants of `<untrusted_source` and `</untrusted_source` stops body text from closing the fence early, and keeping `formattedEvidenceBlock` in the `user` turn (never concatenated into `system`) preserves the model's instruction hierarchy.

</details>

---

### 4. Why does `CitationMarkerFilter` buffer up to the first `24` characters of the stream before emitting visible tokens?
<details>
<summary>Show answer</summary>

When the model lacks evidence, it is instructed to begin with the 23-character sentinel `[INSUFFICIENT_EVIDENCE]`. Because LLM streams deliver arbitrary token chunks (e.g., `[`, `INSUFF`, `ICIENT_EVIDENCE]`), emitting tokens immediately would flash raw sentinel characters on the user's screen. Buffering up to 24 characters (only while the opening remains a valid prefix of `[INSUFFICIENT_EVIDENCE]`) lets the server intercept the sentinel cleanly, replace it with a calm localized English/Arabic refusal, and emit zero citations.

</details>

---

### 5. Why does `ChatController` run all validation, concurrency locking, and credential resolution BEFORE calling `reply.hijack()`?
<details>
<summary>Show answer</summary>

Once Fastify's `reply.hijack()` is called, Fastify hands raw socket control to the handler and bypasses its normal error filter (`ApiExceptionFilter`) and CORS lifecycle hooks. Running all `4xx` checks (`404`, `409 SPACE_ARCHIVED`, `409 DOCUMENT_NOT_READY`, `409 CONCURRENCY_LIMIT_REACHED`, `409 BYOK_KEY_REQUIRED`, `422 VALIDATION_ERROR`) before `reply.hijack()` guarantees clients receive standard typed `ApiErrorEnvelope` JSON responses on errors, and copying `reply.getHeaders()` onto `reply.raw.writeHead` preserves CORS headers once SSE streaming begins.

</details>

---

### 6. Why does `ChatService` commit terminal PostgreSQL state (`messages`, `message_citations`, `usage_ledger`) strictly BEFORE appending the terminal SSE event (`completed` / `failed` / `cancelled`) to Redis Stream?
<details>
<summary>Show answer</summary>

As soon as the mobile client receives a terminal SSE event, it invalidates RTK Query's `Conversation` cache and immediately fetches `GET /v1/spaces/:spaceId/conversations/:id/messages`. If the terminal event were published before Postgres committed, the mobile app could race ahead and read stale `streaming` status or missing `message_citations`. Committing Postgres first (guarded by `WHERE status IN ('pending', 'streaming')`) eliminates that read-after-write race.

</details>

---

### 7. Why does `RedisStreamBufferAdapter` use dedicated duplicated `ioredis` connections for `XREAD BLOCK` and `SUBSCRIBE`, plus a `120s` `gen:abort-flag:{generationId}` key?
<details>
<summary>Show answer</summary>

1. In `ioredis`, blocking commands (`XREAD BLOCK`) and `SUBSCRIBE` occupy the connection exclusively; running them on the shared `REDIS_CLIENT` would starve rate limits, Better Auth sessions, and `XADD` writes. Dedicated duplicated connections closed in `finally` keep the shared client responsive.
2. Redis Pub/Sub is fire-and-forget: if a user taps **Stop** while a generation is still in `pending` before `subscribeAbort` attaches, a Pub/Sub-only signal would be lost. Writing `gen:abort-flag:{generationId}` (`EX 120`) alongside `PUBLISH` and checking it before retrieval and before LLM start guarantees early cancels are always honored.

</details>

---

### 8. Why are SSE sequence numbers `1`-based (`accepted` = `1`) and how does the mobile client recover from network drops or `410 STREAM_EXPIRED`?
<details>
<summary>Show answer</summary>

Making `accepted` have `sequence = 1` means the default reconnect query `GET /v1/generations/:id/events?afterSequence=0` always replays from `accepted` onward without off-by-one skips. When a mobile connection drops mid-stream, `runChatStreamWithReconnect` retries with exponential backoff (`1s`, `2s`, `4s`, max 3 retries) passing `afterSequence = lastSequence`, and Redux `chatStreamSlice` ignores any event with `sequence <= lastSequence`. If the 15-minute Redis Stream buffer has expired (`410 STREAM_EXPIRED`), the client invalidates RTK Query and reloads the authoritative persisted message directly from PostgreSQL.

</details>
