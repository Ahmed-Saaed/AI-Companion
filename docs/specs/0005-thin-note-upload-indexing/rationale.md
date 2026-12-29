# 0005. Rationale: Thin note upload and indexing pipeline

## Context

Slice 1's walking skeleton needs to prove that a reader can bring their own English or Arabic knowledge into a private space and watch it become searchable and vector indexed before Feature 7 adds grounded chat. The system must protect against common upload and ingestion failure modes from day one: untrusted files disguised with `.txt` or `.md` extensions, duplicate uploads wasting storage and embedding spend, mobile network drops during upload or status tracking, worker crashes midway through embedding, and horizontal privilege leaks across users.

At the same time, Spec `0002` already created the full PostgreSQL `17` and `pgvector` schema (`documents`, `document_chunks`, `document_chunk_embeddings`, `ingestion_jobs`, `outbox_jobs`, `deletion_jobs`, `quota_balances`, `usage_ledger`), and Slice 2 will immediately expand this same pipeline to `50 MB` PDF and EPUB books. Choosing a throwaway single hop upload path or naive fixed character chunking in Slice 1 would force a painful rewrite in Slice 2 and degrade retrieval quality in Feature 7.

## Options considered

### Option 1: Presigned R2 upload with server finalize, quick note endpoint, outbox to BullMQ worker, heading aware `js-tiktoken` chunking, and batched idempotent embeddings (Chosen)

Mobile uploads `.txt`/`.md` files straight to private R2 via a short lived presigned `PUT` URL, then calls `finalize` so the API validates exact bytes, UTF 8, magic headers, SHA256, and storage quota before atomically queueing work through `outbox_jobs` to BullMQ. Quick pasted notes use a dedicated `POST /notes` endpoint (`<= 100 KB`) that shares the exact same validation and worker pipeline. The worker runs heading aware `js-tiktoken` chunking (`500` tokens, `60` overlap) and `64` chunk embedding batches with `ON CONFLICT DO NOTHING`, while mobile watches status via conditional `2` second RTK Query polling.

**Pros**:
- Matches Slice 2's exact `50 MB` PDF/EPUB upload architecture with zero API server memory buffering.
- Reuses Spec `0002` tables verbatim with zero new SQL migrations.
- Prevents duplicate R2 uploads via pre flight SHA256 check while still verifying authoritative bytes server side.
- Idempotent chunk replacement and per batch embedding avoid double billing on transient provider retries.

**Cons**:
- Requires a background sweep to expire abandoned `uploaded` rows whose mobile client closed before calling `finalize`.
- Adds one extra HTTP round trip (`upload-url` + `PUT` + `finalize`) compared to direct multipart upload.

### Option 2: Direct multipart upload to NestJS API with synchronous inline embedding

Mobile sends `.txt`/`.md` files directly to `apps/api` using `@fastify/multipart`, and the API chunks and calls the embedding provider inline inside the HTTP request before returning `201 Indexed`.

**Pros**:
- Simplest possible code path for tiny text notes with no presigned URLs, no outbox relay, and no polling.
- Immediate synchronous response when the note is short.

**Cons**:
- Fails under `5 MB` notes or slow embedding APIs (HTTP timeouts, blocked connections, no resumable retries).
- Does not prove the BullMQ worker or explicit `uploaded -> queued -> extracting -> chunking -> embedding -> indexed` state machine required by `AGENTS.md` and Slice 2.

### Option 3: Presigned R2 upload with dedicated Server Sent Events (SSE) status stream and new `upload_sessions` table

Uses a separate `upload_sessions` table for pending uploads and pushes live ingestion state changes over a dedicated Redis pub/sub SSE channel per space.

**Pros**:
- Instant sub second status transitions on mobile with zero polling traffic.
- Keeps abandoned uploads completely out of the `documents` table.

**Cons**:
- Requires a new SQL migration despite Spec `0002` explicitly modeling the `uploaded` status on `documents`.
- Pulls SSE reconnect and Redis pub/sub complexity into Feature 6 before Feature 7 needs streaming, slowing the Tracer Bullet thread for minimal user gain.

## Rationale

Option 1 directly satisfies every constraint from Context without overbuilding or painting Slice 2 into a corner. Using presigned R2 `PUT` URLs with a strict server side `finalize` step keeps binary file bytes out of NestJS memory (essential for `50 MB` books in Slice 2) while honoring the security invariant that client metadata is never trusted. Pairing that with a dedicated `POST /notes` endpoint (`100 KB` cap) gives mobile users a frictionless way to paste English or Arabic notes without juggling temporary device files.

Reusing the `documents` table's `uploaded` state (with a `1` hour stale sweep) avoids unnecessary schema churn while making the entire ingestion state machine observable from day one. Finally, heading aware `js-tiktoken` (`cl100k_base`) chunking at `500` tokens with `60` token overlap and deterministic `packages/shared` Arabic normalization gives Feature 7 clean, verifiable bilingual passages, while `64` chunk `ON CONFLICT DO NOTHING` batches and conditional `2` second mobile polling keep operational complexity low and retries safe.
