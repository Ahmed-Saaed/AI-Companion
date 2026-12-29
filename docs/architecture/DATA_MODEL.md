# Data Model

This is a conceptual starting point. Validate exact columns, indexes, constraints, and Prisma mappings in Phase 0.

## Core relational entities
### User
- id
- email / auth provider identity
- display_name
- created_at, updated_at

### KnowledgeSpace
- id
- owner_user_id
- name
- description nullable
- created_at, updated_at, deleted_at nullable

### Document
- id
- knowledge_space_id
- owner_user_id
- original_filename
- normalized_filename
- mime_type
- byte_size
- object_storage_key
- content_hash
- status: uploaded | queued | extracting | chunking | embedding | indexed | failed | deleting | deleted
- page_count nullable
- language nullable
- failure_code nullable
- created_at, updated_at, indexed_at nullable

### DocumentChunk
- id
- document_id
- knowledge_space_id
- ordinal
- content
- token_count
- page_number nullable
- section_path nullable
- char_start nullable
- char_end nullable
- metadata JSONB
- embedding vector (dimension determined by selected embedding model)
- created_at

### Conversation
- id
- owner_user_id
- knowledge_space_id
- title
- created_at, updated_at, archived_at nullable

### Message
- id
- conversation_id
- role: user | assistant | system-internal (do not expose internal prompts)
- content
- status: pending | streaming | completed | failed | cancelled
- model_provider nullable
- model_name nullable
- input_tokens nullable
- output_tokens nullable
- latency_ms nullable
- created_at, completed_at nullable

### MessageCitation
- id
- assistant_message_id
- document_id
- chunk_id
- quote_start nullable
- quote_end nullable
- rank
- relevance_score nullable
- created_at

### SavedKnowledge
- id
- owner_user_id
- knowledge_space_id nullable
- source_message_id nullable
- source_document_id nullable
- title
- content
- created_at, updated_at

### UsageLedger
- id
- owner_user_id
- operation
- provider
- model
- input_tokens
- output_tokens
- estimated_cost
- idempotency_key
- created_at

### IngestionJob
- id
- document_id
- status
- attempts
- last_error_code nullable
- started_at nullable
- completed_at nullable
- created_at, updated_at

## Important constraints and indexes
- Every read/write is scoped by owner and authorized space.
- Unique content hash per owner/space may support duplicate detection; do not silently merge user documents without UX.
- Unique chunk ordinal per document.
- Unique idempotency key for retryable commands.
- Index document status and created_at for library queries.
- Index messages by conversation_id and created_at.
- Vector index choice and tuning depend on embedding model and dataset size; benchmark rather than guessing.
- Consider row-level security only as defense-in-depth, not a substitute for application authorization.

## Deletion semantics
Deleting a document must:
1. Mark it deleting and prevent new retrieval.
2. Remove vector/chunk rows and derived cached content.
3. Delete original object storage content.
4. Invalidate related retrieval caches.
5. Update ingestion jobs and document state.
6. Record completion or a retryable failure.
7. Respect backups and provider retention policies disclosed to the user.

Deleting a knowledge space cascades according to explicit product confirmation and retention rules. Do not make destructive cascade behavior implicit.
