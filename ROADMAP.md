# AI Companion — 8-Week Roadmap

The roadmap is a target, not permission to skip architecture or quality gates. Re-estimate after Phase 0.

## Phase 0 — Before Week 1
- Inspect the repository and actual JS Mastery nine skills.
- Create `docs/SKILLS_MAP.md`.
- Validate product scope, UX flows, provider choices, security model, and cost assumptions.
- Produce system context/container diagrams, data model, API contracts, ingestion sequence, RAG flow, threat model, and Week 1 backlog.
- Present open decisions and wait for approval.

## Week 1 — Foundation and experience design
- Repository structure, TypeScript strict, lint/format, CI.
- Expo app shell, navigation, theme, typography, reusable components.
- Backend NestJS skeleton, health checks, configuration validation.
- PostgreSQL/Prisma setup, migrations, test harness.
- UX prototypes for library, upload, chat, and source citations.

**Exit:** app and API run; CI passes; architecture decisions documented.

## Week 2 — Identity and knowledge spaces
- Authentication and session handling.
- User profile and private knowledge spaces.
- Ownership/authorization policies and tests.
- Library screen, create/rename/archive space.
- API error conventions and pagination.

**Exit:** authenticated user can create and manage private spaces; cross-user access tests pass.

## Week 3 — Upload and ingestion pipeline
- Secure upload initiation and completion.
- Private object storage adapter.
- File validation and metadata extraction.
- Queue-backed ingestion jobs.
- Text extraction, normalization, chunking, and status reporting.
- Retry, deduplication, and failure visibility.

**Exit:** supported document can be uploaded, processed, and shown as indexed with inspectable metadata.

## Week 4 — Semantic search and RAG foundation
- Embedding provider adapter.
- Vector persistence and metadata filtering.
- Hybrid retrieval decision (semantic plus lexical where useful).
- Retrieval API and source snippets.
- Evaluation dataset and baseline metrics.

**Exit:** queries retrieve relevant chunks from the correct knowledge space with stable source references.

## Week 5 — AI chat and streaming
- Conversation/message persistence.
- Prompt assembly with bounded retrieved context.
- LLM provider adapter and structured error handling.
- SSE stream endpoint and mobile incremental rendering.
- Citations linked to retrieved sources.
- Insufficient-evidence response behavior.

**Exit:** user can ask a question and receive a streamed, source-grounded answer with inspectable citations.

## Week 6 — Knowledge workflows
- Conversation history and search.
- Save answer/snippet to knowledge.
- Rename/delete documents and spaces.
- Re-indexing and deletion lifecycle.
- Voice input only if core reliability and time permit; never at the expense of citations and retrieval quality.

**Exit:** complete end-to-end knowledge workflow with recoverable states.

## Week 7 — Reliability, privacy, and evaluation
- Prompt-injection and authorization tests.
- File parser hardening and limits.
- Rate limits, quotas, token/cost accounting.
- Retrieval and citation evaluation.
- Network interruption, stream reconnect, and job retry tests.
- Performance and accessibility pass.

**Exit:** documented quality results, threat mitigations, and no critical known security defects.

## Week 8 — Release and portfolio presentation
- EAS development/preview builds and release checklist.
- Seed demo workspace with clearly licensed/public sample documents.
- Record demo: upload → processing → ask → streamed cited answer → inspect source.
- Architecture diagrams, trade-off write-up, test/evaluation report.
- Case study describing constraints, decisions, and measurable outcomes.

**Exit:** reproducible demo, portfolio case study, and maintainable repository.

## Scope protection
Do not add multi-user collaboration, autonomous agents, browser crawling, complex note editors, team admin, or multi-provider orchestration until the core upload-to-cited-answer loop is reliable.
