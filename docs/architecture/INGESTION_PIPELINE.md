# Document Ingestion Pipeline

## Goal
Turn an uploaded source into searchable, traceable chunks without losing source provenance or allowing untrusted file content to compromise the system.

## Lifecycle
```text
Upload intent
  -> private object storage upload
  -> finalize + server validation
  -> enqueue ingestion job
  -> file type/signature/size checks
  -> malware scan where available
  -> text extraction
  -> normalization
  -> chunking + metadata assignment
  -> embedding generation
  -> vector + relational persistence
  -> indexed
```

Any stage can fail with a stable error code and a retry policy. Preserve enough diagnostics to debug without logging document contents.

## Upload controls
- Allowlist supported formats.
- Verify extension, declared MIME, magic bytes/file signature, and parser-detected type.
- Enforce per-file and per-user storage limits.
- Generate storage keys server-side; never use raw user filenames as object keys.
- Use private buckets/containers and short-lived upload permissions.
- Protect against path traversal, archive bombs, malformed PDFs, oversized pages, and parser resource exhaustion.
- Consider antivirus scanning and sandboxed parsing based on deployment capabilities.

## Extraction
- PDF text extraction is in MVP.
- Scanned PDF OCR is an explicit product decision; do not claim OCR support unless implemented and tested.
- TXT and Markdown should normalize encoding and line endings.
- DOCX support should be included only after testing extraction quality and resource limits.
- Preserve page numbers, headings, section paths, and source offsets when available.

## Chunking
- Chunk on semantic boundaries where possible: headings, paragraphs, lists.
- Enforce token-based maximum chunk size.
- Use measured overlap rather than arbitrary large overlap.
- Preserve metadata: document ID, page, section, ordinal, language, and offsets.
- Avoid splitting tables/code in ways that destroy meaning where parser support allows.
- Version chunking strategy so documents can be re-indexed after changes.

## Embeddings and persistence
- Record embedding provider/model/version and dimensions.
- Do not mix vectors from incompatible embedding spaces in the same retrieval index.
- Batch requests within provider limits.
- Retry transient errors with exponential backoff and jitter.
- Make each stage idempotent.
- Store chunk text and vector metadata with strict owner/space scoping.

## Re-indexing and deletion
- Re-indexing creates a controlled new version or replaces old chunks atomically.
- Do not expose partially indexed documents as ready.
- Deletion immediately excludes the document from retrieval, then removes derived and original data.
- Retain auditable status without retaining deleted content beyond the declared policy.

## Operational metrics
- Upload success/failure
- Extraction duration and failure category
- Chunks per document
- Embedding latency and provider errors
- Queue age and retry count
- Indexing completion time
- Cost per indexed page/document
