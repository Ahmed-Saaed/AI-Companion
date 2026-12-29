# AI Companion — Personal Knowledge Assistant

A portfolio-grade mobile product that turns a user's documents, notes, and saved knowledge into a private, searchable, conversational knowledge space.

## Product promise
**Your knowledge, connected. Ask better questions of everything you've saved.**

Users create knowledge spaces, add PDFs and other supported documents, ask questions grounded in their own sources, explore citations, save useful answers, and retrieve knowledge through semantic search.

## Why this project is distinct from MarketOS
MarketOS demonstrates transactional business software, inventory consistency, offline-first operations, and role-based workflows.

AI Companion demonstrates:
- LLM provider integration and provider abstraction
- Retrieval-Augmented Generation (RAG)
- Document upload, parsing, chunking, and indexing pipelines
- Embeddings and vector search
- Streaming AI responses
- Source-grounded answers and citation UX
- Background processing and job orchestration
- Token/cost observability, rate limits, and privacy controls

## Suggested stack
- Mobile: React Native, Expo Development Builds, TypeScript strict, Expo Router
- State: Redux Toolkit + RTK Query
- Forms/validation: React Hook Form + Zod
- Local storage: SQLite for local metadata/cache and resilient drafts; server is source of truth
- Backend: Node.js + NestJS + TypeScript
- Database: PostgreSQL + Prisma
- Vector search: pgvector initially, behind a retrieval interface
- File storage: S3-compatible object storage behind a storage adapter
- Queue: Redis + BullMQ or equivalent for ingestion jobs
- AI: provider adapter for embeddings and chat completion; select providers after Phase 0 evaluation
- Streaming: Server-Sent Events (SSE) for chat token streaming unless a verified platform constraint favors another transport
- Testing: Jest, React Native Testing Library, Supertest, ingestion/retrieval evaluation tests, Maestro
- Delivery/observability: GitHub Actions, EAS Build, Sentry, structured logs, metrics and tracing

Do not hard-code a model or vendor into domain logic. Verify current SDKs, pricing, data retention, regional availability, and mobile streaming behavior before choosing providers.

## Start
1. Read `AGENTS.md`.
2. Read the product, architecture, data, ingestion, retrieval, and AI documents.
3. Read `START_HERE_PROMPT.md`.
4. Ask your coding agent to inspect the actual nine JS Mastery skills available in the environment and map them to this project. Do not invent skill names.
5. Complete Phase 0 and get approval before feature implementation.

## Documents
- `AGENTS.md` — engineering rules
- `PROGRESS.md` — status, assumptions, decisions, risks
- `ROADMAP.md` — eight-week delivery plan
- `START_HERE_PROMPT.md` — kickoff prompt
- `docs/product/PRD.md` — product requirements
- `docs/architecture/SYSTEM_DESIGN.md` — system architecture
- `docs/architecture/DATA_MODEL.md` — relational and vector data model
- `docs/architecture/API_STREAMING.md` — API and streaming contracts
- `docs/architecture/INGESTION_PIPELINE.md` — document ingestion lifecycle
- `docs/architecture/RAG_RETRIEVAL.md` — retrieval and answer grounding
- `docs/architecture/SECURITY_PRIVACY_COST.md` — privacy, security, cost controls
- `docs/adr/README.md` — architecture decision records
