# 0001. Adopt a pnpm monorepo with Expo, NestJS, Drizzle on Neon pgvector, and dual mode AI adapters

**Date**: 2026-12-26
**Status**: In Progress

## Summary

You are building AI Companion as a single `pnpm` monorepo (one repository holding your mobile app, backend API, and shared schemas) using TypeScript in strict mode. The mobile app runs on Expo Development Builds (targeting Android first while keeping iOS compatible packages), and the backend runs as a NestJS modular monolith (one structured codebase split by domain modules) on Fastify with Drizzle ORM, Neon PostgreSQL (`pgvector`), BullMQ on Redis, and Cloudflare R2 private storage. To serve both paid store buyers and a zero cost free tier, all AI calls go through provider interfaces supporting our managed OpenAI quota alongside a Bring Your Own Key (BYOK) free mode for user supplied Google Gemini AI Studio or OpenAI keys.

## Decision

**Chosen option**: Option 1: TypeScript `pnpm` monorepo (`apps/mobile`, `apps/api`, `packages/shared`) with Expo Development Builds, NestJS 12 on Fastify, Drizzle ORM on Neon PostgreSQL with `pgvector` HNSW and Postgres full text search, Better Auth, BullMQ on Redis with a PostgreSQL outbox, Cloudflare R2 object storage, and provider interfaces supporting managed OpenAI and user BYOK (Google Gemini and OpenAI).

We will run the entire product from one strict TypeScript workspace with vendor neutral ports (clean TypeScript interfaces that hide external SDKs) around LLM generation, multilingual embeddings, hybrid retrieval, object storage, document parsing, push notifications, and Android store receipt verification (basis: `AGENTS.md`, vendor interface and modular monolith rules).

**Implementation skills**: `nestjs` (`nestjs/agent-skills`, `.agents/skills/nestjs/`) · `nestjs-feature` (`nestjs/agent-skills`, `.agents/skills/nestjs-feature/`) · `nestjs-data` (`nestjs/agent-skills`, `.agents/skills/nestjs-data/`) · `nestjs-auth` (`nestjs/agent-skills`, `.agents/skills/nestjs-auth/`) · `nestjs-production` (`nestjs/agent-skills`, `.agents/skills/nestjs-production/`) · `nestjs-testing` (`nestjs/agent-skills`, `.agents/skills/nestjs-testing/`) · `nestjs-best-practices` (`kadajett/agent-nestjs-skills`, `.agents/skills/nestjs-best-practices/`) · `neon-drizzle` (`neondatabase/ai-rules`, `.agents/skills/neon-drizzle/`) · `better-auth-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-best-practices/`) · `better-auth-security-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-security-best-practices/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`) · `maestro-mobile-testing` (`tovimx/maestro-mobile-testing-skill`, `.agents/skills/maestro-mobile-testing/`)

## Rationale

Reasoning, full stack option comparisons, Phase 0 cost and threat analysis, and references: see [rationale.md](rationale.md).

## Proposed stack

| Layer | Choice | Reason |
|---|---|---|
| Repository and workspace | Single `git` monorepo with `pnpm` workspaces (`node-linker=hoisted` in `.npmrc` for Expo Metro and Windows Android Gradle path safety) across `apps/mobile`, `apps/api`, and `packages/shared` (`tsc` compiled to `dist/` `.js` and `.d.ts` exports before `apps/api`) | Shares Zod contracts and TypeScript types safely across Node 22 ESM and React Native Metro without symlink duplication or Windows `MAX_PATH` failures (basis: `pnpm` workspace hoisting for React Native). |
| Language and runtime | TypeScript `5.x` strict mode (`strict: true`, `noUncheckedIndexedAccess: true`; `NodeNext` plus `unplugin-swc` decorator metadata in `apps/api`, Expo `bundler` config in `apps/mobile`) on Node.js `22` LTS (ESM) and Hermes | Catches null and boundary bugs at compile time while preserving runtime NestJS decorator metadata in both builds and Vitest runs (basis: `AGENTS.md`, TypeScript strict rule; `.agents/skills/nestjs/`). |
| Shared contracts | Zod `4.2+` schemas in `packages/shared` validated via NestJS 12 `StandardSchemaValidationPipe` and generating OpenAPI in `apps/api` | Gives one Standard Schema validation source of truth for REST inputs and outputs, SSE event envelopes, mobile forms, and structured LLM JSON outputs (basis: `AGENTS.md`, explicit schema rule; `.agents/skills/nestjs-feature/`). |
| Mobile framework and target | React Native via Expo SDK `58+` Development Builds (Android first, iOS ready native libraries) | Supports custom native modules and real streaming networking while focusing early validation on the Google Play release target (basis: `docs/scope/scope.md`; https://docs.expo.dev). |
| Mobile routing, state, and cache | Expo Router, Redux Toolkit with RTK Query, React Hook Form, and `expo-sqlite` | Combines typed file routing and settled Redux server/client state rules with resilient local SQLite storage for unsent drafts and metadata cache (basis: `AGENTS.md`, Redux Toolkit and draft persistence rules). |
| Mobile UI and bilingual RTL | React Native `StyleSheet` semantic tokens plus `i18next` and `expo-localization` | Delivers calm editorial typography and native English left to right and Arabic right to left layout mirroring from day one without CSS runtime overhead (basis: `docs/scope/scope.md`, Feature 4). |
| Backend framework | NestJS `12` modular monolith on the Fastify HTTP adapter (`apps/api`, business routes under `/v1/*`, `@nestjs/terminus` on `/health` and `/ready`) | Enforces clean domain module boundaries and constructor dependency injection for vendor ports with low overhead HTTP and streaming (basis: `.agents/skills/nestjs/`; https://nestjs.com). |
| Primary database | Managed Neon PostgreSQL `17` in EU Central Frankfurt (`pgvector >= 0.8.0`, pooled `DATABASE_URL` for runtime plus unpooled `DATABASE_URL_DIRECT` for migrations) and local Docker `pgvector/pgvector:pg17` in dev | Keeps users, spaces, chunks, conversations, usage ledger, and outbox in one ACID database with instant dev branches and local offline parity (basis: `.agents/skills/neon-drizzle/`; https://neon.tech). |
| ORM and migrations | Drizzle ORM (`drizzle-orm` and `drizzle-kit`) wired via a dedicated `DRIZZLE_DB` `pg` Pool provider (`migrations` run as a release CLI step, never on replica boot) | Provides native TypeScript `pgvector` columns, HNSW index definitions, and similarity operators identically across Neon and local Docker Postgres (basis: `.agents/skills/neon-drizzle/`; https://orm.drizzle.team). |
| Vector and lexical search | Hybrid search in PostgreSQL (`pgvector >= 0.8.0` partial HNSW indexes per `embeddingModel` with `hnsw.iterative_scan = relaxed_order`, plus Arabic normalized Postgres full text search using `arabic` and `simple` dictionaries) fused via Reciprocal Rank Fusion | Prevents post filter starvation on smaller spaces, normalizes Arabic diacritics and letter variants (`أ/إ/آ`, `ى/ي`, `ة/ه`) before lexical indexing and search, and avoids running a second search cluster (basis: `docs/architecture/RAG_RETRIEVAL.md`, hybrid retrieval). |
| Authentication | Better Auth hosted in `apps/api` on `/api/auth/*` (encapsulated raw body Fastify route scope, `better-auth/adapters/drizzle`, `storeSessionInDatabase: true`, replacing `@nestjs/authentication`) with `@better-auth/expo` storing only a compact opaque session token in `expo-secure-store` | Keeps session payloads well under the `2048` byte iOS `SecureStore` ceiling, avoids Fastify body stream conflicts, works offline on local Docker, and actively aborts open SSE streams on session revocation (basis: `.agents/skills/better-auth-best-practices/`). |
| Background jobs | BullMQ on fixed price Railway TCP Redis (`ioredis` with `maxRetriesPerRequest: null`, Docker Redis in dev) fed by an event triggered PostgreSQL outbox relay (immediate flush on write plus `30` second `FOR UPDATE SKIP LOCKED` fallback sweep) in a headless `NestFactory.createApplicationContext()` worker (`src/worker.ts`) | Guarantees atomic job persistence without burning pay per request Redis polling fees or blocking Neon idle scale to zero (basis: `AGENTS.md`, outbox pattern; https://docs.bullmq.io). |
| Private file storage | Cloudflare R2 locked to the `eu` bucket jurisdiction via AWS S3 SDK v3 (plus local MinIO in Docker with split `S3_INTERNAL_ENDPOINT` and `S3_PUBLIC_ENDPOINT` for Android emulator `10.0.2.2` / `adb reverse` access) | Keeps stored books inside EU storage jurisdiction with zero egress fees while ensuring presigned upload URLs work cleanly from Android emulators and physical devices in local dev (basis: `AGENTS.md`, private storage rule; https://developers.cloudflare.com/r2). |
| Document parsers | Isolated Node `worker_threads` (max `2` concurrent per `>= 1 GB` worker container, temporary disk file streaming, `256 MB` V8 heap cap, and hard timeouts) running `unpdf` (`pdfjs-dist`) for PDFs and streaming `yauzl` plus `fast-xml-parser` (`processEntities: false`, bounded depth) for EPUBs | Prevents zip bombs, XML entity expansion, and full archive RAM buffering from crashing the background worker while preserving page and chapter provenance (basis: `AGENTS.md`, parser isolation rule; https://unjs.io). |
| AI chat and embeddings | Managed tier on OpenAI (`gpt-4.1-mini` and `text-embedding-3-small` at `1536` dimensions); Free BYOK tier supporting user Google Gemini AI Studio (`gemini-2.5-flash` and `gemini-embedding-001` at `1536` dimensions with explicit L2 normalization) or OpenAI keys | Gives paid buyers instant grounded chat and gives free users a zero cost to us path, while L2 normalizing truncated Gemini sub vectors for accurate `pgvector` cosine similarity (basis: https://platform.openai.com/docs; https://ai.google.dev). |
| Streaming transport | `POST` to create generation plus Server Sent Events (`GET /v1/generations/:id/events`) read via native `expo/fetch` `ReadableStream` with Redis Stream sequence cursor replay (falling back to Postgres message status polling on `503` if Redis is temporarily unavailable) | Delivers smooth incremental tokens on React Native and recovers deterministically after mobile cell drops or transient cache restarts (basis: `docs/architecture/API_STREAMING.md`; https://docs.expo.dev). |
| Push notifications | Expo Push Service via `expo-notifications` (backed by Firebase Cloud Messaging on Android) | Sends background book indexing completion alerts and optional daily flashcard review reminders through one mobile token adapter (basis: `docs/scope/scope.md`, Features 8 and 12). |
| Store billing verification | Direct Google Play Developer API and Real Time Developer Notifications verified inside `apps/api` | Verifies paid quota bundle receipts idempotently on our server without paying a recurring revenue share to a billing middleman (basis: `docs/scope/scope.md`, Feature 13). |
| Hosting and region | Containerized `api` and `worker` services on Railway (EU West region) with fixed price Railway TCP Redis, co located near EU Central Neon Postgres and EU jurisdiction Cloudflare R2 | Settles `trustProxy`, private networking, and container health checks on one managed platform matching your installed Railway tooling without serverless timeout limits (basis: single region co location principle). |
| Observability and testing | Sentry (mobile and NestJS with strict PII and prompt redaction; `@nestjs/observe` disabled), `nestjs-pino` redacted JSON logs, Vitest with `unplugin-swc` (`apps/api`, `packages/shared`), Jest plus React Native Testing Library (`apps/mobile`), and Maestro E2E | Covers unit, integration, RAG faithfulness evaluation, and real Android UI flows without leaking user document text or secrets into logs or error reports (basis: `AGENTS.md`, redaction and quality gates; `.agents/skills/vitest/`; `.agents/skills/maestro-mobile-testing/`). |

### Workspace and module boundaries

```text
ai-companion/
  apps/
    mobile/                  # Expo SDK 58+ app (Android first, iOS compatible)
      src/
        app/                 # Expo Router route entrypoints only
        core/                # Redux store, RTK Query base API, SSE client, SQLite, auth, theme, i18n
        features/            # Product domains: auth, spaces, documents, upload, search, chat, citations, takeaways, flashcards, saved, billing, settings
        shared/              # Reusable base UI primitives, RTL layout helpers, hooks
    api/                     # NestJS 12 ESM modular monolith (HTTP API + worker entrypoints)
      src/
        main.ts              # Fastify HTTP + SSE server bootstrap
        worker.ts            # BullMQ ingestion, outbox relay, and deletion worker bootstrap
        modules/             # Domain logic: auth, users, spaces, documents, uploads, ingestion, retrieval, ai, conversations, takeaways, flashcards, saved, usage, billing
        infrastructure/      # Concrete adapters: database (Drizzle), queue (BullMQ), storage (R2/S3), llm, embeddings, vector, parsers, notifications, play-billing, crypto, telemetry
        common/              # Auth guards, tenant ownership interceptors, Zod validation pipe, typed errors
  packages/
    shared/                  # Pure TypeScript + Zod schemas, error codes, SSE envelopes, ingestion states
  docker-compose.yml         # Local pgvector:pg17, redis:7-alpine, and minio for offline dev and CI
```

### Mandatory vendor port interfaces (`apps/api`)

Domain services inside `apps/api/src/modules/*` depend only on exported `Symbol` injection tokens and TypeScript port interfaces, never on vendor SDK classes. In Feature 1, every external port ships with a deterministic local no op or in memory stub binding so the monorepo boots and passes CI completely offline with zero third party API keys:

1. `LlmProviderPort`: streamed chat completion and Zod validated structured output generation accepting a resolved credential context, `AbortSignal` timeout/cancellation handle, and model target, normalizing token usage and mapping vendor failures into typed domain error codes (`INVALID_API_KEY`, `RATE_LIMITED`, `QUOTA_EXHAUSTED`, `PROVIDER_TIMEOUT`, `PROVIDER_UNAVAILABLE`, `CONTENT_FILTERED`).
2. `EmbeddingProviderPort`: batched text embedding accepting a resolved credential context and asymmetric `purpose` (`'document' | 'query'`), validating non NaN finite numbers and enforcing unit L2 vector normalization on `number[]` of length `1536` (`OpenAiEmbeddingAdapter` for `text-embedding-3-small`, `GeminiEmbeddingAdapter` for `gemini-embedding-001` pinned to `outputDimensionality: 1536` with L2 normalization).
3. `VectorRetrievalPort`: hybrid retrieval requiring non optional `ownerUserId`, `knowledgeSpaceId`, `embeddingProvider`, `embeddingModel`, and `languageHint` (`'en' | 'ar' | 'auto'`), combining partial HNSW `pgvector` indexes (`hnsw.iterative_scan = relaxed_order`) with Arabic normalized Postgres full text search (`arabic` and `simple`).
4. `ObjectStoragePort`: presigned upload URL creation (using `S3_PUBLIC_ENDPOINT` and constrained by byte length and content type), range read `headBytes` for server side magic byte verification (using `S3_INTERNAL_ENDPOINT`), streaming file downloads to worker temp files, and hard object deletion.
5. `DocumentParserPort`: isolated `worker_threads` execution accepting a bounded temporary disk file path (never a `50 MB` in memory `Buffer`) and yielding page or chapter segments with character offsets, enforcing `800` max pages, `256 MB` V8 heap cap, streaming `yauzl` unzip byte ratio limits, `fast-xml-parser` with `processEntities: false`, wall clock timeouts, and scanned image PDF detection.
6. `CredentialVaultPort`: envelope encryption and decryption for user BYOK keys (`AES-256-GCM` with a `32` byte binary master keyring supporting `CURRENT` and `PREVIOUS` `masterKeyVersion` tags and Authenticated Additional Data bound to `userId:keyId:provider`), plus runtime credential resolution from a `keyRecordId` so plaintext keys never enter BullMQ Redis job payloads.
7. `OutboxJobPort`: transactional outbox row insertion inside a caller's Drizzle database transaction paired with an immediate best effort Redis relay wakeup and deterministic BullMQ `jobId` deduplication (`removeOnComplete` / `removeOnFail` bounded).
8. `StreamBufferPort`: append, sequence cursor replay (`afterSequence`), completion/ttl expiry, and cross process abort pub/sub (triggered on user cancel, session logout, or account deletion) over Redis Streams.
9. `NotificationPort`: push token registration and notification dispatch for background ingestion completion and spaced repetition reminders.
10. `StoreBillingPort`: server side Google Play purchase token verification and idempotent webhook event parsing.

### Dual quota architecture, security, and deletion baselines

- **Zero cost to us Free Tier (BYOK)**: Free accounts receive `0` managed AI tokens from our keys and a strict `50 MB` cloud storage cap (`50 MB` and `800` pages max per file). To run indexing, chat, takeaways, or AI card generation for free, the user supplies a free Google AI Studio Gemini key or their own OpenAI key, and can set personal daily or monthly token caps in the app.
- **Paid Managed Tier and Top Up Bundles**: Paid Google Play buyers receive `1 GB` cloud storage (`50 MB` and `800` pages max per file) and a starter managed AI allowance capped under `$0.75` in wholesale OpenAI token cost (tracked atomically in `UsageLedger` before and after each job or generation), plus optional verified Google Play top up bundles.
- **BYOK key protection and keyring rotation**: User API keys are encrypted via `CredentialVaultPort` (`AES-256-GCM` with a unique random per row data encryption key wrapped by a versioned `BYOK_MASTER_KEY` keyring and bound via AAD to `userId:keyId:provider`). Background BullMQ jobs store only `keyRecordId` and decrypt in memory at provider call time; API responses return only provider name, health status, and last 4 characters; and all secrets and raw prompts are redacted from Pino logs and Sentry events.
- **Embedding space lock and one tap BYOK reindex**: Each `KnowledgeSpace` records its `embeddingProvider` and `embeddingModel` when created. If a user's managed OpenAI quota runs out and they attach a free Gemini BYOK key, existing saved knowledge, takeaways, and flashcards remain readable immediately, while searching or chatting in an OpenAI indexed space prompts a one tap background reindex of that space from its stored R2 source files onto `gemini-embedding-001` rather than mixing incompatible vectors.
- **Prompt injection and untrusted data boundary**: Retrieved book and note chunks are wrapped inside untrusted evidence delimiters, system prompts forbid following instructions found inside source text, no external tool execution is exposed to the chat model, and every citation ID returned to mobile is verified against the exact chunk IDs supplied in that turn's retrieval set.
- **EU regional co location, external BYOK disclosure, and 24 hour hard purge**: Our infrastructure runs in EU West/Central (Railway EU West, Neon EU Central Frankfurt, and Cloudflare R2 with `eu` jurisdiction restriction), and our managed OpenAI API calls run with model training disabled. Because free Google AI Studio BYOK keys run under the user's personal Google account terms (where Google may log or train on free tier inputs outside our EU boundary), attaching a free Gemini BYOK key displays an explicit user consent disclosure before saving. Deleting a document, space, or account marks records `deleting` in one transaction, aborts any active SSE streams, hides data immediately from search and chat, and runs an idempotent BullMQ purge of R2 objects, chunks, vectors, and Redis stream caches within `24` hours.

## Consequences

**Positive**:
- Free users cost `$0.00` in wholesale AI tokens while still getting full server side PDF and EPUB parsing, hybrid `pgvector` retrieval, and multi device sync within a bounded `50 MB` free storage footprint.
- Drizzle ORM with Neon PostgreSQL keeps relational ownership checks, `pgvector` HNSW similarity, Arabic and English lexical search, and transactional outbox writes inside one ACID database.
- Sharing Zod contracts in `packages/shared` prevents drift between NestJS endpoints, RTK Query hooks, SSE stream events, and structured LLM outputs.
- Local Docker Compose (`Postgres + pgvector`, `Redis`, `MinIO`) lets you build, debug, and run integration tests completely offline without burning cloud quotas.

**Negative / tradeoffs**:
- Supporting both OpenAI and Google Gemini in BYOK mode means maintaining and testing two AI provider adapters (`OpenAiAdapter` and `GeminiAdapter`) and enforcing per space embedding model locks so vectors never mix.
- Storing BYOK keys in PostgreSQL for background worker compatibility makes `BYOK_MASTER_KEY` a high value secret requiring envelope encryption, key rotation support, and strict log redaction audits.
- Running Redis alongside PostgreSQL adds a second stateful infrastructure dependency (mitigated by Docker Compose locally and managed Upstash or Railway Redis in production).
- Node `worker_threads` isolate V8 heap spikes and allow forced termination, but native C++ buffer bugs inside Node itself are less isolated than a separate container sandbox (mitigated by pure JS/WASM `unpdf` and strict `50 MB` upload size caps).

**Neutral**:
- NestJS 12 runs as native ESM (`"type": "module"`), so backend relative imports use `.js` extensions and injected classes must use value imports rather than `import type`.
- Switching from Android first development builds to iOS later will require an Apple Developer account, EAS iOS signing, and an Apple StoreKit adapter behind `StoreBillingPort` (already tracked in Deferred scope).

## Follow-up

- [ ] Initialize `git` at the repository root before scaffolding workspaces so commits, hooks, and `/check` diffs work cleanly.
- [ ] Capture project wide conventions from `.agents/skills/nestjs/`, `.agents/skills/nestjs-best-practices/`, `.agents/skills/neon-drizzle/`, and `.agents/skills/vitest/` into root `AGENTS.md` during Feature 2 (`/audit`).
- [ ] Capture area specific conventions in nested context files once scaffolded: `.agents/skills/better-auth-best-practices/` and `.agents/skills/better-auth-security-best-practices/` in `apps/api/src/modules/auth/AGENTS.md` (explicitly noting Better Auth replaces `@nestjs/authentication`); `.agents/skills/nestjs-data/`, `.agents/skills/nestjs-feature/`, `.agents/skills/nestjs-production/`, and `.agents/skills/nestjs-testing/` in `apps/api/AGENTS.md` (noting `nestjs-pino` + Sentry replace `@nestjs/observe` and custom `DRIZZLE_DB` `pg` Pool powers Neon + Docker parity); and `.agents/skills/maestro-mobile-testing/` in `apps/mobile/AGENTS.md`.
- [ ] Reconcile older placeholder mentions of Prisma, Express, Jest on backend, and the skill count in `README.md`, `AGENTS.md`, and `docs/architecture/*` during Feature 2 (`/audit`) or `/sync` so contributors follow Spec `0001`.
- [ ] Connect your chosen optional MCP servers in your local agent MCP settings when ready: Railway plugin (`antigravity-plugins-partners/plugin/railway`), Better Auth MCP (`https://mcp.better-auth.com/mcp`), Upstash Redis MCP (`@upstash/mcp-server`), and Maestro CLI MCP (`maestro mcp`), alongside your existing Neon, Cloudflare, and Expo MCP connections.
- [ ] Produce `docs/SKILLS_MAP.md` and `docs/learning/01-stack-question-bank.md` alongside the runnable monorepo skeleton when building Feature 1 (`/develop stack and architecture`).
