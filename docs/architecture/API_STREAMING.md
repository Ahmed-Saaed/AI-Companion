# API and Streaming Contracts

Use versioned REST endpoints and generated/maintained OpenAPI contracts. Exact schemas are Phase 0 deliverables.

## REST surface (proposed)
### Spaces
- `POST /v1/spaces`
- `GET /v1/spaces`
- `GET /v1/spaces/:spaceId`
- `PATCH /v1/spaces/:spaceId`
- `DELETE /v1/spaces/:spaceId`

### Documents
- `POST /v1/spaces/:spaceId/uploads` — create upload intent
- `POST /v1/uploads/:uploadId/complete` — finalize upload
- `GET /v1/spaces/:spaceId/documents`
- `GET /v1/documents/:documentId`
- `POST /v1/documents/:documentId/retry`
- `DELETE /v1/documents/:documentId`

### Search
- `POST /v1/spaces/:spaceId/search`
- Request: query, optional filters, bounded result count
- Response: source title, excerpt, location metadata, relevance metadata

### Conversations
- `POST /v1/spaces/:spaceId/conversations`
- `GET /v1/spaces/:spaceId/conversations`
- `GET /v1/conversations/:conversationId`
- `POST /v1/conversations/:conversationId/messages` — initiate generation
- `GET /v1/generations/:generationId/events` — stream events
- `POST /v1/generations/:generationId/cancel`

### Saved knowledge
- `POST /v1/saved`
- `GET /v1/saved`
- `PATCH /v1/saved/:savedId`
- `DELETE /v1/saved/:savedId`

## Streaming recommendation
Evaluate Server-Sent Events (SSE) first for one-way token/event delivery. The mobile client sends commands over HTTPS and receives the generation stream over SSE. Confirm the chosen React Native networking implementation supports required streaming semantics on target OS versions.

## Event envelope
Every event should include:
- `event_id`: stable unique ID
- `generation_id`
- `sequence`: monotonic sequence within generation
- `type`: accepted | token | citation | usage | completed | failed | cancelled
- `data`: typed event payload

Example conceptual event sequence:
```text
accepted
token("The document explains...")
token(" three key principles...")
citation({ citationId, documentId, page, excerpt })
usage({ inputTokens, outputTokens })
completed({ messageId })
```

## Reconnect and persistence
- Persist generation status and final content server-side.
- Define whether reconnect replays events from a sequence cursor or returns a snapshot plus remaining events.
- Deduplicate by event_id/sequence on client.
- Persist partial assistant output only with explicit status; do not present an interrupted generation as completed.
- Handle cancellation idempotently.
- Avoid holding a database transaction open during the model stream.

## Error conventions
Use stable error codes such as:
- `SPACE_NOT_FOUND`
- `DOCUMENT_NOT_READY`
- `QUOTA_EXCEEDED`
- `UPLOAD_INVALID`
- `INGESTION_FAILED`
- `GENERATION_TIMEOUT`
- `PROVIDER_UNAVAILABLE`
- `STREAM_EXPIRED`
- `INSUFFICIENT_EVIDENCE`

Never return provider secrets or raw stack traces.
