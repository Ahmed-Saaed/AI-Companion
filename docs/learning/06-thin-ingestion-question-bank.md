# 06 · Thin note upload and indexing: question bank

Self quiz for Spec 0005. Try to answer out loud first, then open the answer.

<details><summary>1. Why is the upload two steps (upload-url, then finalize) instead of posting the file to the API?</summary>

The phone sends bytes straight to private R2 on a short lived presigned `PUT`, so the API never buffers a file and the same path works for 50 MB books in Slice 2. The API still never trusts that upload: `finalize` re reads the object server side, validates it, and recomputes the SHA256 before anything is queued.

</details>

<details><summary>2. In what order does finalize validate, and why does `MZ` text still pass?</summary>

`FILE_TOO_LARGE`, then `EMPTY_DOCUMENT` (0 bytes), then `INVALID_FILE_SIGNATURE` (NUL byte or binary magic), then `INVALID_UTF8_ENCODING` (fatal `TextDecoder`), then `EMPTY_DOCUMENT` (whitespace only). A PE executable is only recognised when the file is at least 64 bytes and `PE\0\0` sits at the offset stored at `0x3C`, so a note that merely starts with the letters `MZ` is accepted.

</details>

<details><summary>3. What happens if the real hash differs from the one the client sent and matches an existing note?</summary>

`finalize` returns `409 DUPLICATE_DOCUMENT` but keeps the row in `uploaded` and leaves the R2 object in place. The user can confirm and call `finalize` again with `allowDuplicate: true`; declining makes the app `DELETE` the pending row.

</details>

<details><summary>4. Why is `storage_bytes_used` incremented only where an `ingestion_jobs` row is created?</summary>

Quota must move in the same transaction that makes the note real. That makes `EXISTS (SELECT 1 FROM ingestion_jobs WHERE document_id = $1)` the authoritative proof that a document was counted. `DELETE` copies that answer into the purge payload as `storageCounted`, so an upload that never finalized can never decrement usage.

</details>

<details><summary>5. Why do quick notes write to R2 before the quota transaction opens?</summary>

A `FOR UPDATE` lock on `quota_balances` serialises every upload for that user. Holding it across a network call to object storage would stall all of them. The object is written first, and deleted if the transaction fails.

</details>

<details><summary>6. Why does the worker use an outbox table instead of calling BullMQ from the API?</summary>

If the API committed the document and then Redis was down, the job would be lost. The `outbox_jobs` row commits in the same transaction as the document, and a relay publishes it later. Publishing uses the row's `deduplication_job_id` as the BullMQ `jobId`, so publishing twice still yields one job.

</details>

<details><summary>7. How does the relay stop two workers publishing the same row?</summary>

Rows are claimed with `FOR UPDATE SKIP LOCKED` and stamped with `locked_by` plus a 60 second `locked_until`. The final `published` update is fenced on `locked_by`, so a stalled worker cannot overwrite a lease another worker has since taken.

</details>

<details><summary>8. What makes ingestion safe to retry?</summary>

Every transition is a conditional `UPDATE ... WHERE status = <expected>`. A retry at status `embedding` with chunks present skips extraction and resumes at chunks without an embedding row. Embedding rows use `ON CONFLICT DO NOTHING`, and each committed batch writes one `usage_ledger` row whose key is `embed_<jobId>_batch_<n>`.

</details>

<details><summary>9. Why is the batch index `floor(firstPendingOrdinal / 64)`?</summary>

Only whole batches commit, so the first unembedded chunk is always at a multiple of 64. A retry therefore recomputes the same key for the same batch and `ON CONFLICT DO NOTHING` prevents a second ledger row.

</details>

<details><summary>10. Which failures retry and which stop immediately?</summary>

Retryable codes (rate limit, timeout, provider unavailable, storage read failed, internal error) get 3 BullMQ retries at 5s, 25s, and 125s, and only mark the note `failed` after the last attempt. Terminal codes (bad signature, bad UTF-8, empty, missing or invalid key, quota exhausted, content filtered) throw `UnrecoverableError` and fail at once, and the app hides the Retry button for them.

</details>

<details><summary>11. How do chunk offsets stay trustworthy for citations?</summary>

Every chunk is a contiguous slice of the BOM stripped, LF normalised text, so `text.slice(charStart, charEnd) === content`. Overlap is built from whole trailing paragraphs (never invented text) and resets at heading boundaries. `charStart` and `charEnd` are 0 based UTF 16 offsets; `lineStart` and `lineEnd` are 1 based and inclusive.

</details>

<details><summary>12. Why is `#` parsing limited to `md` and skipped inside code fences?</summary>

In plain `.txt` a line starting with `#` is just text, and inside a fenced code block it is a comment or shell prompt. Treating either as a heading would invent section paths and split chunks in the wrong place.

</details>

<details><summary>13. What does `AI_PROVIDER_MODE` separate from `ADAPTER_MODE`?</summary>

`ADAPTER_MODE=live` selects real Postgres, Better Auth, MinIO and Redis. `AI_PROVIDER_MODE=stub` independently keeps embeddings deterministic, so the whole pipeline can run locally and in CI without AI keys. `stub` is rejected in production.

</details>

<details><summary>14. How does a delete race an in flight ingestion?</summary>

`DELETE` flips the row to `deleting`, which hides it from every read. The worker re checks status and `knowledge_spaces.deleting_at` before each transition, and treats a PostgreSQL `23503` foreign key error as a clean cancellation, marking the job `cancelled` instead of reviving the note.

</details>

<details><summary>15. Why does the mobile app poll only while `hasActiveJobs` is true and the app is in the foreground?</summary>

Polling every 2 seconds forever wastes battery and data. The server computes `hasActiveJobs` over the whole space with an indexed `EXISTS`, so a note on a later page still keeps the list live, and polling stops as soon as nothing is processing.

</details>

<details><summary>16. Where do unsent quick notes live and when are they erased?</summary>

In `expo-sqlite/kv-store` under `draft:quick-note:<userId>:<spaceId>`, saved on every edit so backgrounding loses nothing. Sign Out and any `401` run the session wipe, which removes every `draft:quick-note:*` key.

</details>
