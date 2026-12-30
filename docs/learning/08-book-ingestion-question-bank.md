# Question Bank 08: Book Ingestion for PDF and EPUB (Spec 0007)

Self-check questions covering the architecture, security invariants, Arabic text fidelity, storage accounting, and push notification design in Slice 2.

---

### 1. Why does PDF and EPUB parsing run in a fresh Node `worker_threads` thread per book instead of directly inside the BullMQ job handler?

<details>
<summary>Show answer</summary>

Untrusted 50 MB PDFs and EPUB ZIP archives can trigger runaway loops, parser crashes, or memory spikes. Running each book in a fresh `worker_threads` thread with `resourceLimits: { maxOldGenerationSizeMb: 256 }`, an in-process concurrency semaphore of `2`, and an awaited `60` second `worker.terminate()` guarantees that a malformed or pathological book can never stall the NestJS event loop, exhaust container RAM, or leak state across jobs. Awaiting `worker.terminate()` before `rm(tempDir)` also prevents open-file-handle cleanup errors on Windows.

</details>

---

### 2. Why must `pdfjs-dist` be configured with bundled `cMapUrl` (`cMapPacked: true`) and Unicode `NFKC` normalization for Arabic PDFs?

<details>
<summary>Show answer</summary>

Many digital Arabic PDFs encode glyphs with Identity-H CIDFont mappings and Arabic Presentation Forms (`U+FB50..U+FEFF`). Without bundled CMaps, `pdfjs-dist` extracts empty or garbled text. Without `NFKC` normalization, Presentation Forms fail to match standard Arabic queries in chunk previews and PostgreSQL full-text search. Meanwhile, `sanitizeExtractedText` strips `U+0000`, C0/C1 controls, `U+200B`, and `U+FEFF` while preserving Arabic joiners (`U+200C`, `U+200D`) so Arabic shaping stays natural.

</details>

---

### 3. How does the EPUB parser defeat ZIP bombs, path traversal, XXE, and false-positive DRM rejections on Arabic ebooks?

<details>
<summary>Show answer</summary>

- **ZIP bombs**: `yauzl` opens with `lazyEntries: true` and `validateEntrySizes: true`, and the parser counts **actual streamed bytes** from `openReadStream` (never trusting forged ZIP headers) to enforce `500` entries max, `20 MB` per entry, `200 MB` total uncompressed, and `50:1` compression ratio for entries `> 1 MB`.
- **Path traversal & symlinks**: URL-decoded entry paths containing `..`, leading `/` or `\`, drive letters, or Unix symlink mode bits (`0o120000`) are rejected as `ARCHIVE_BOMB_DETECTED`.
- **XXE**: `fast-xml-parser` runs with `processEntities: false`.
- **Font obfuscation vs DRM**: `META-INF/encryption.xml` explicitly permits IDPF (`http://www.idpf.org/2008/embedding`) and Adobe (`http://ns.adobe.com/pdf/enc#RC`) font obfuscation algorithms (widely used to embed Arabic fonts in legitimate ebooks) while rejecting any other `<EncryptedData>` algorithm with `DRM_PROTECTED_EPUB`.

</details>

---

### 4. Why does `finalize` use `O(1)` streaming `inspectAndHashObject` for PDFs and EPUBs instead of downloading the file into a Buffer?

<details>
<summary>Show answer</summary>

A `50 MB` book buffered in Node heap RAM during concurrent `finalize` requests would spike API memory and risk OOM crashes. `inspectAndHashObject` streams chunks from R2/MinIO in bounded `O(1)` memory, captures only the first `512` magic bytes (`%PDF-` or `PK\x03\x04`), computes the authoritative SHA256 digest in one pass, and destroys the stream immediately if `bytesRead > maxBytes`.

</details>

---

### 5. How does `documents.storage_accounted` prevent both 50 MB quota leaks and double decrements?

<details>
<summary>Show answer</summary>

`finalize` and `createQuickNote` set `documents.storage_accounted = true` when incrementing `quota_balances.storage_bytes_used`. If the background worker later rejects a book with an invalid-file terminal error (`SCANNED_IMAGE_PDF_UNSUPPORTED`, `ARCHIVE_BOMB_DETECTED`, etc.), `markFailed` locks `quota_balances FOR UPDATE`, flips `storage_accounted = false`, decrements `storage_bytes_used` once, and stages a durable `resource.hard-purge` (`mode: 'r2_only'`) job to delete the R2 object while keeping the failed card visible. When the user later clicks `DELETE`, `deleteDocument` locks `quota_balances FOR UPDATE`, reads `storage_accounted` (`false`), and passes `storageCounted = false` to `ResourcePurgeService` so quota is never decremented twice. Non-file errors (`API_KEY_INVALID`, `PARSER_TIMEOUT`) keep `storage_accounted = true` and the R2 object intact so the user can retry.

</details>

---

### 6. Why are book completion push notifications dispatched through a separate `notification-push` queue, and how are shared devices protected?

<details>
<summary>Show answer</summary>

Running Expo Push delivery in a separate `notification-push` BullMQ queue (`3` attempts, `5s`/`25s`/`125s`) guarantees that transient Expo outages never fail or roll back an already-indexed book. Before sending, `PushNotificationProcessor` re-checks that the document is not deleting/deleted and the account is not deleting, truncates the book title to `60` code points (never quoting private book text on the lock screen), and prunes any `DeviceNotRegistered` tokens. On shared devices, mobile unregisters the token best-effort **before** voluntary Sign Out, and `AuthSessionGate` silently reclaims the token on sign-in via `ON CONFLICT (expo_push_token) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id`.

</details>
