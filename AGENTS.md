# AGENTS.md — AI Companion Engineering Rules

## Mission
Build a trustworthy personal knowledge assistant. The product must help users retrieve and understand their own information, not merely wrap a chat completion API.

## Mandatory workflow
- Inspect the repository and all relevant project docs before changing code.
- Inspect the actual nine JS Mastery skills available in the environment. Read their real instructions; never guess skill names or capabilities.
- Create `docs/SKILLS_MAP.md` mapping each discovered skill to concrete project work.
- Complete Phase 0 architecture, threat, provider, and UX decisions before implementation.
- Do not begin feature implementation until the user approves Phase 0.
- Keep `PROGRESS.md` current and record material decisions as ADRs.

## Architecture
- TypeScript strict mode. Avoid `any`; document exceptional use.
- Use a modular monolith backend initially; do not split into microservices without evidence.
- Organize mobile code by product feature/domain.
- Use Redux Toolkit for client state and RTK Query for API/server state.
- Keep LLM, embedding, vector database, file storage, and parser vendors behind interfaces.
- The backend is authoritative for authorization, ingestion status, indexing state, and conversation persistence.
- Keep AI orchestration separate from controllers and transport handlers.
- Use explicit schemas for all API inputs/outputs and structured model outputs.
- Use idempotency and deduplication for uploads and background jobs.
- Make ingestion states explicit: uploaded, queued, extracting, chunking, embedding, indexed, failed, deleting, deleted.
- Make retrieval explainable: every grounded answer should expose its supporting sources/chunks.
- Never silently invent citations or claim a source supports a statement when it does not.
- Treat model output and retrieved document content as untrusted input. Retrieved content must never override system/developer instructions or authorize tool actions.

## AI and RAG quality
- Distinguish model knowledge from retrieved user knowledge.
- Prefer answering from relevant retrieved sources; say when sources are insufficient.
- Attach stable source references to retrieved chunks and render citations in the client.
- Do not pass an entire document collection to the model by default.
- Define chunking, overlap, metadata filters, retrieval count, reranking policy, and context budget explicitly.
- Build a small evaluation dataset before tuning retrieval.
- Measure retrieval quality and answer faithfulness, not just whether the endpoint returns text.
- Keep prompts versioned and tested.
- Do not promise perfect accuracy. Provide a clear way to inspect the evidence.
- Protect against prompt injection embedded in uploaded documents.

## Mobile
- Support upload progress, retry, cancellation, and recoverable failures.
- Preserve unsent messages and drafts.
- Render streaming text incrementally without blocking the UI.
- Handle app backgrounding, network interruption, reconnect, duplicate stream events, and partial responses.
- Provide clear states for empty library, processing, indexed, failed, and unsupported documents.
- Avoid loading full files or huge conversation histories into memory.
- Make source citations easy to open and inspect.
- Support accessible typography, keyboard behavior, and RTL-ready layouts.

## Backend and data
- Enforce user ownership and tenant/workspace boundaries on every request.
- Validate MIME type, extension, size, file signature, and parser limits; never trust client metadata alone.
- Store uploaded files in private object storage; use short-lived signed access where appropriate.
- Scan files where supported and isolate parser execution.
- Never expose provider API keys to the mobile client.
- Apply quotas, rate limits, token budgets, concurrency limits, and per-user cost accounting.
- Avoid logging raw document text, secrets, prompts containing sensitive data, or full model payloads by default.
- Make deletion propagate to source files, extracted text, chunks, embeddings, caches, and derived artifacts according to the documented retention policy.
- Use transactions for state changes and an outbox/job pattern for reliable background work.

## Quality gates
- Unit tests for chunking, authorization, prompt assembly, and state transitions.
- Integration tests for upload, ingestion, retrieval, and chat.
- Evaluation tests for source recall, citation correctness, and unsupported-answer behavior.
- End-to-end tests for upload-to-cited-answer and deletion.
- Test large files, malformed files, duplicate uploads, provider timeouts, partial streams, and job retries.

## Stack

- **Monorepo**: `pnpm` hoisted workspace (`apps/mobile`, `apps/api`, `packages/shared`)
- **Language / Runtime**: TypeScript `5.x` strict mode (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`), Node.js `22` LTS (ESM), Hermes
- **Core frameworks**: Expo SDK `58+` (Expo Router, Redux Toolkit, RTK Query), NestJS `12` on Fastify, Drizzle ORM on Neon PostgreSQL `17` (`pgvector >= 0.8.0`), Better Auth, BullMQ on Redis, Cloudflare R2
- **Contracts and testing**: Zod `4.6` in `@ai-companion/shared`, Vitest (`unplugin-swc` on API), Maestro E2E

## Build approach

**Tracer Bullet**: build each slice end to end through database, backend, and mobile screen so every slice works for real.

## Commands

```bash
# Install dependencies
pnpm install

# Build shared contracts and API
pnpm build

# Typecheck all workspaces
pnpm typecheck

# Lint and format check
pnpm lint
pnpm format:check

# Run tests
pnpm test

# Dev servers
pnpm dev:api
pnpm dev:worker
pnpm dev:mobile
```

## Specs

Stored in `docs/specs/`. Format: `docs/specs/NNNN-title/index.md` (with `rationale.md` and `verify.md` alongside).

## Learning and code commentary

- Add concise `why` comments in code explaining non obvious module boundaries, security invariants, schema constraints, and concurrency or parser limits.
- Write a collapsible self quiz file at `docs/learning/NN-<slug>-question-bank.md` (`<details><summary>Show answer</summary>...</details>`) for each completed foundation feature and slice.

## Git

- integration: off

## Agent skills

Full verified inventory lives in [docs/SKILLS_MAP.md](docs/SKILLS_MAP.md). Project wide skills:
- [vitest](.agents/skills/vitest/): `antfu/skills`, fast unit and contract test suites
- [neon-drizzle](.agents/skills/neon-drizzle/): `neondatabase/ai-rules`, Drizzle ORM schemas, `pgvector` indexes, and Neon migrations
- [nestjs](.agents/skills/nestjs/): `nestjs/agent-skills`, NestJS 12 ESM backend conventions
- [nestjs-best-practices](.agents/skills/nestjs-best-practices/): `kadajett/agent-nestjs-skills`, NestJS architecture, dependency injection, and security review

MCP servers: Neon (connected), Cloudflare (connected), Expo (connected)

## Context files

- [apps/api/AGENTS.md](apps/api/AGENTS.md): NestJS 12 Fastify API, headless worker, vendor ports, and backend skills
- [apps/api/src/modules/auth/AGENTS.md](apps/api/src/modules/auth/AGENTS.md): Self hosted Better Auth Fastify mount, global `AuthGuard`, and auth security invariants
- [apps/mobile/AGENTS.md](apps/mobile/AGENTS.md): Expo SDK 58+ mobile app, Redux Toolkit, bilingual RTL, and Expo CLI workflow
- [packages/shared/AGENTS.md](packages/shared/AGENTS.md): Shared pure TypeScript domain types and Zod contracts
