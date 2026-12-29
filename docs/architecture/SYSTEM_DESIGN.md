# System Design

## 1. High-level architecture
Use a modular monolith backend with asynchronous workers. Keep the architecture simple enough to ship, but isolate vendor-specific capabilities.

```text
React Native App
  ├── Auth / Library / Upload / Search / Chat / Saved Knowledge
  ├── Redux Toolkit + RTK Query
  ├── Streaming client (SSE)
  └── Local SQLite cache + draft persistence
          |
          | HTTPS REST + SSE
          v
NestJS API
  ├── Identity & Authorization
  ├── Knowledge Spaces & Documents
  ├── Upload Orchestration
  ├── Ingestion Jobs
  ├── Retrieval / RAG Orchestrator
  ├── Conversations & Messages
  ├── Usage / Quotas / Billing-ready metering
  └── Provider Adapters
       ├── LLM
       ├── Embeddings
       ├── Object Storage
       └── Vector Retrieval
          |
          +--> PostgreSQL (+ pgvector)
          +--> Private Object Storage
          +--> Redis / Job Queue
          +--> Worker process
```

## 2. Main modules
- Identity: accounts, sessions, authorization.
- Knowledge: spaces, documents, saved items.
- Upload: upload intents, signed URLs, validation, finalization.
- Ingestion: extraction, normalization, chunking, embeddings, indexing.
- Retrieval: authorization-scoped search, ranking, context assembly.
- AI Orchestration: prompt templates, model selection, generation, citations.
- Conversation: threads, messages, stream lifecycle.
- Usage: quotas, token accounting, rate limits, cost attribution.
- Observability: structured events, metrics, traces, redacted error reporting.

## 3. Mobile architecture
Feature-oriented structure:
```text
src/
  app/
  core/
    api/
    auth/
    config/
    database/
    navigation/
    theme/
    telemetry/
  features/
    spaces/
    documents/
    upload/
    search/
    chat/
    citations/
    saved/
    settings/
  shared/
    components/
    hooks/
    utils/
    types/
```
Use Redux Toolkit for client-owned state and RTK Query for remote state. Do not mirror the entire server database into Redux manually.

## 4. Backend architecture
```text
src/
  modules/
    auth/
    users/
    spaces/
    documents/
    uploads/
    ingestion/
    retrieval/
    ai/
    conversations/
    usage/
  infrastructure/
    database/
    queue/
    storage/
    llm/
    embeddings/
    vector/
    telemetry/
  common/
    guards/
    filters/
    validation/
    errors/
```
Keep domain rules independent from provider SDKs.

## 5. Data flow
Upload is an asynchronous workflow:
1. Client requests an upload intent.
2. API authorizes the target space and returns constrained upload instructions.
3. Client uploads to private object storage.
4. Client finalizes upload.
5. API validates metadata and creates an ingestion job/outbox record.
6. Worker extracts, normalizes, chunks, embeds, and indexes.
7. Document status becomes indexed or failed.
8. Client refreshes/polls status or receives a future notification.

Chat:
1. Client creates a message request with conversation and space IDs.
2. API verifies ownership and quotas.
3. Retrieval finds authorized relevant chunks.
4. Orchestrator builds bounded context and prompt.
5. Model streams output.
6. Server persists final assistant message and citation metadata.
7. Client renders tokens and citations.

## 6. Reliability
- Persist job intent transactionally using an outbox or equivalent.
- Jobs are at-least-once; handlers must be idempotent.
- Use timeouts, bounded retries, exponential backoff, and dead-letter handling.
- Never assume a client disconnect means the generation should always be cancelled; define explicit cancellation semantics.
- Store generation state so reconnect behavior is deterministic.
- Make ingestion and deletion observable.

## 7. Architectural quality
Do not introduce microservices, Kafka, a graph database, or a dedicated vector database without measured need. PostgreSQL + pgvector is a reasonable initial baseline, but retrieval must be abstracted and benchmarked.
