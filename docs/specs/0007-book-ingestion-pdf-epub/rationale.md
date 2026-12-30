# 0007. Book ingestion for PDF and EPUB: Rationale

## Context

Slice 1 proved the end to end ingestion and grounded chat loop using plain text (`.txt`) and Markdown (`.md`) notes up to `5 MB`. The core product promise of AI Companion is helping bilingual English and Arabic readers upload full length books (digital PDFs and EPUB ebooks up to `50 MB` and `800` pages), ask grounded questions with verifiable chapter and page citations, and retain what they read.

Moving from `5 MB` UTF 8 notes to `50 MB` binary books introduces four engineering forces that Spec `0005` did not have to solve:

1. **Untrusted binary parser risk**: PDFs and ZIP backed EPUBs can contain decompression bombs, XML external entity (XXE) payloads, path traversal entries, infinite font/stream loops, or multi hundred megabyte object graphs that can crash Node.js if parsed on the main event loop or inside the HTTP API process.
2. **Storage quota fairness on async rejection**: Unlike `5 MB` notes that are validated synchronously in `finalize`, deep book checks (scanned image detection, `800` page cap, encryption/DRM, archive bombs) must run asynchronously in the worker. If a Free BYOK user (`50 MB` total storage cap) uploads a `45 MB` scanned PDF and the worker rejects it, leaving the R2 object and `storage_bytes_used` occupied would unfairly lock their account until manual deletion, while blindly decrementing storage on both worker failure and later `DELETE` would corrupt `quota_balances`.
3. **Bilingual provenance and Arabic PDF quirks**: Citations for books need real chapter titles (`sectionPath`) and page numbers (`pageNumber`, `pageEnd`), and many Arabic PDFs encode glyphs using Unicode Arabic Presentation Forms (`U+FB50..U+FEFF`) that break word tokenization and search unless normalized.
4. **Long running UX and shared device privacy**: Indexing a 600 page book takes tens of seconds across extraction and batched embeddings. Users leave the app while it runs, so they need coarse progress updates and a localized push notification on completion or failure, without leaking private book passages on lock screens or sending alerts to a previous user on a shared phone.

## Options considered

### Option 1: Extend the existing Spec 0005 pipeline in place with pure JS parsers in isolated Node worker_threads and Expo Push via NotificationPort

Keep one modular monolith codebase and extend `DocumentParserPort` with an isolated Node `worker_threads` adapter (`256 MB` `resourceLimits`, `60s` timeout, concurrency `2`) running `pdfjs-dist` (legacy Node build) for PDF and `yauzl` + `fast-xml-parser` + `htmlparser2` for EPUB. Stream R2 objects through SHA256 on `finalize` in `O(1)` memory, add `documents.storage_accounted` plus book metadata and progress columns in migration `0003`, and deliver push notifications via `expo-server-sdk` on a dedicated `notification-push` BullMQ queue.

**Pros**:
- Zero new services, Docker sidecars, or native C++ OS binaries to maintain across Windows dev, CI, and Railway EU West containers.
- Full programmatic control over ZIP bomb caps, XXE disabling, DRM detection, scanned PDF thresholds, outline trees, and Arabic NFKC normalization.
- Reuses existing `outbox_jobs`, `push_tokens`, `DocumentParserPort`, `NotificationPort`, and `document_chunks` columns designed in Spec `0002`.

**Cons**:
- Pure JavaScript `pdfjs-dist` extraction is slower than native C++ `pdftotext` on very large 800 page PDFs.
- Streaming up to `50 MB` on `finalize` adds internal R2 read bandwidth and a few hundred milliseconds of HTTP latency.
- `worker_threads` share the same OS process kernel space (though with separate V8 isolates and heap limits), offering slightly weaker isolation than a separate container or subprocess.

### Option 2: Native C++ parser binaries (Poppler pdftotext) or a separate Python/Rust parsing microservice

Shell out to `pdftotext` / `pdfinfo` for PDFs (or run a dedicated FastAPI/PyMuPDF sidecar container) and communicate over HTTP or stdout pipes.

**Pros**:
- Extremely fast C++ PDF text extraction with low RAM overhead on huge books.
- OS process or container boundary isolates native crashes cleanly from Node.js.

**Cons**:
- Adds native binary packaging across Dockerfiles, GitHub Actions CI, and local Windows developer machines (or an entire second runtime, deployment unit, and network hop in Railway).
- Violates the modular monolith constraint in `AGENTS.md` before any real throughput bottleneck is measured.
- `pdftotext` still does not parse EPUB archives, requiring a separate EPUB stack anyway.

### Option 3: All in one convenience libraries (pdf-parse + epub2) running directly in the BullMQ worker event loop

Install high level wrapper packages and invoke them directly inside `DocumentIngestionService` without `worker_threads` or custom `yauzl` archive guards.

**Pros**:
- Fewest lines of code to wire up initially.

**Cons**:
- A single malformed PDF or EPUB zip bomb blocks or OOM crashes the entire BullMQ worker process, killing other users' in flight jobs.
- Wrapper libraries hide archive entry counts, uncompressed byte totals, and XML entity settings, weakening security against untrusted uploads.
- `pdf-parse` drops fine grained per page text and outline metadata needed for accurate page and chapter provenance.

## Rationale

Option 1 directly satisfies every force in Context while honoring the modular monolith and security rules in `AGENTS.md`. Running `pdfjs-dist` (legacy Node build) and `yauzl` + `fast-xml-parser` + `htmlparser2` inside `worker_threads` with `resourceLimits.maxOldGenerationSizeMb = 256`, a `60` second `terminate()` timeout, and a concurrency cap of `2` matches the exact `SYSTEM_LIMITS` recorded in Spec `0001` without introducing C++ OS dependencies or a second microservice before scale demands one.

Streaming R2 reads through `ObjectStoragePort.inspectAndHashObject` keeps `finalize` at `O(1)` memory while preserving authoritative SHA256 duplicate detection before queueing. Adding `documents.storage_accounted` in additive migration `0003` closes the async storage leak where a `45 MB` scanned PDF could trap a Free BYOK user's `50 MB` quota, while guaranteeing a subsequent `DELETE` never double decrements `quota_balances.storage_bytes_used`. Finally, isolating Expo Push delivery (`expo-server-sdk` + `expo-notifications`) behind `NotificationPort` and its own `notification-push` BullMQ queue ensures push outages or stale tokens (`DeviceNotRegistered`) never disrupt book indexing, while `ON CONFLICT (expo_push_token) DO UPDATE` plus Sign Out unregistering keeps shared devices private.
