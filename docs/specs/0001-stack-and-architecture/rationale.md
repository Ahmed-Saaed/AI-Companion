# 0001. Rationale and decision record: Stack and architecture

## Context

AI Companion is a bilingual (English and Arabic) mobile personal knowledge and active memory assistant for books, documents, and notes (basis: `docs/scope/scope.md`; `docs/product/PRD.md`). Users upload private sources (`TXT` and `Markdown` in Slice 1, full length digital `PDF` and `EPUB` books up to `50 MB` and `800` pages in Slice 2), ask questions that stream answers with tappable passage citations, search by concept or exact wording in Arabic and English, distill cited chapter takeaways, and review spaced repetition flashcards.

Several hard forces shape the foundational architecture:

1. **Strict trust and privacy boundaries**: Every knowledge space, book, chunk, vector, conversation, and flashcard belongs to a single user and must enforce ownership on every HTTP request, retrieval query, and stream subscription (basis: `AGENTS.md`, ownership rule). Uploaded files are untrusted inputs that can carry malformed PDFs, zip bombs inside EPUBs, or prompt injection payloads embedded in book passages.
2. **Sustainable unit economics with a zero cost free tier**: Paid Android downloads include `1 GB` of private storage and a bounded starter AI allowance (capped under `$0.75` in wholesale provider cost) expandable via Google Play top up bundles. Alongside paid quota, you require a free version of the app that costs us `$0.00` in AI provider spend while letting users control their own AI quota and monthly limits across devices and background book indexing jobs.
3. **Mobile streaming and background reliability**: Mobile networks drop frequently and users background the app while `500` page books index or long answers stream. Ingestion and deletion must survive restarts idempotently, and chat token streams must reconnect cleanly without duplicating or losing tokens.
4. **Bilingual Arabic and English fidelity**: Both the UI (native right to left and left to right layout mirroring) and the retrieval engine (multilingual embeddings paired with Arabic and English lexical matching) must treat Arabic as a first class language from day one rather than a late patch.
5. **Solo/small team operational simplicity**: There are `0` existing source files. Operating microservices, a separate vector cluster, or Kubernetes would burn engineering time on infrastructure rather than retrieval quality, citation precision, and mobile polish (basis: `AGENTS.md`, modular monolith rule).

Compliance and privacy scope: storing user emails, personal study libraries, and encrypted Bring Your Own Key (BYOK) credentials serving Europe and MENA requires GDPR aligned data minimization, EU compute and storage co location (with explicit user consent disclosure whenever a free user opts to send queries through a personal free tier AI key governed by external provider terms), strict PII and secret log redaction, user data export, and verifiable hard deletion within `24` hours.

## Options considered

### Option 1: TypeScript `pnpm` monorepo with Expo, NestJS on Fastify, Drizzle on Neon `pgvector`, Better Auth, BullMQ + Redis, R2, and Dual Mode AI Adapters (Chosen)

One `pnpm` monorepo (`node-linker=hoisted` for Windows Android Gradle and Expo Metro compatibility, with `packages/shared` compiled via `tsc` for Node 22 ESM and Metro) sharing Zod `4.2+` schemas end to end. Mobile uses Expo SDK `58+` Development Builds (Android first, iOS ready), Expo Router, Redux Toolkit + RTK Query, `expo-sqlite`, and `expo/fetch` `ReadableStream` SSE. Backend runs as a NestJS `12` modular monolith on Fastify (`api` and `worker` containers on Railway EU West with fixed price Railway TCP Redis) with Better Auth (`/api/auth/*` raw body scope), Drizzle ORM on Neon PostgreSQL (`pgvector >= 0.8.0` partial HNSW + Arabic normalized Postgres full text search), BullMQ fed by an event triggered Postgres outbox, EU jurisdiction Cloudflare R2 storage, isolated `worker_threads` parsers (`unpdf`, streaming `yauzl`, `fast-xml-parser` with `processEntities: false`), and `10` `Symbol` injected vendor ports supporting managed OpenAI (`gpt-4.1-mini`, `text-embedding-3-small`) plus versioned `AES-256-GCM` AAD bound user BYOK keys for free Google Gemini AI Studio or OpenAI.

**Pros**:
- Satisfies every `AGENTS.md` rule natively: strict TypeScript, Redux Toolkit + RTK Query, modular monolith DI boundaries, transactional outbox jobs, and zero vendor lock in across AI, storage, vector search, and billing (basis: `AGENTS.md`).
- Drizzle ORM provides first class TypeScript support for `pgvector` columns, HNSW indexes, and hybrid SQL queries on Neon without Prisma raw SQL string escapes (basis: https://orm.drizzle.team; https://neon.tech).
- Delivers a genuine `$0` AI cost free tier because free users can supply a no cost Google AI Studio Gemini key (`gemini-2.5-flash` + `gemini-embedding-001` pinned to `1536` dimensions) while paid users get frictionless managed OpenAI quota.
- Runs 100% offline in local dev and CI via Docker Compose (`Postgres + pgvector`, `Redis`, `MinIO`) with zero cloud dependency.

**Cons**:
- Maintaining two AI adapter implementations (`OpenAI` and `Google Gemini`) and per space embedding model locks adds upfront adapter test surface compared to a single hardcoded vendor.
- Operating Redis alongside PostgreSQL adds a second backing service for queues and SSE reconnect buffers, and storing encrypted BYOK keys in Postgres requires careful master key secret hygiene.

### Option 2: Separate repositories with Expo, NestJS on Express, Prisma on Postgres, and Managed Only OpenAI

Splits mobile and backend into two git repositories synced via generated OpenAPI clients, keeps the initial roadmap suggestion of NestJS on Express with Prisma ORM and `pgvector`, and runs a single managed OpenAI key for all users with a small free trial token grant funded by us.

**Pros**:
- Matches the initial `README.md` placeholder list (`Prisma` and `Express`) and avoids building BYOK key encryption or a second AI provider adapter.
- Independent repo histories enforce hard separation between mobile and server dependencies.

**Cons**:
- A free trial funded by our OpenAI key exposes us to unbounded free tier token spend and abuse, violating your zero cost free tier requirement.
- Prisma lacks native typed `pgvector` index and cosine operator support, forcing untyped `$queryRaw` SQL strings inside core retrieval and migration paths.
- Separate repositories slow down Tracer Bullet vertical slices because every schema tweak requires publishing and regenerating cross repo OpenAPI types.

### Option 3: Expo with a Backend as a Service (Supabase Auth, Storage, `pgvector`, and Edge Functions)

Replaces the custom NestJS server and BullMQ worker with direct client queries against Supabase Row Level Security, Supabase Storage, and short lived Deno Edge Functions for RAG chat and ingestion.

**Pros**:
- Cuts initial backend boilerplate for auth, storage uploads, and simple CRUD tables.

**Cons**:
- Serverless Edge Function CPU, memory, and execution timeouts break reliable parsing and chunking of `50 MB` (`800` page) PDF and EPUB books (basis: serverless stateful workload limits).
- Pushes orchestration and database coupling toward client and vendor specific Edge runtimes, conflicting with `AGENTS.md` rules requiring an authoritative modular monolith backend and clean vendor interfaces.

### Option 4: Expo with Serverless Cloudflare Workers, Vectorize, R2, and Queues

Runs the entire backend on Cloudflare Workers V8 isolates using Cloudflare Queues, R2, Vectorize (external vector store), and Neon Postgres over HTTP.

**Pros**:
- Zero idle compute cost, instant global edge routing, and tight native R2 binding integration.

**Cons**:
- Splits relational metadata (Postgres) from vector embeddings (Vectorize), eliminating single transaction deletion and single query SQL ownership + hybrid FTS filtering.
- Workers `128 MB` isolate memory cap cannot safely parse large `50 MB` multi chapter PDFs in memory without introducing a separate container worker anyway.

## Rationale

Option 1 wins because it aligns directly with every product force without adding speculative distributed infrastructure. A single `pnpm` monorepo with `packages/shared` lets each Tracer Bullet slice update a Zod schema, NestJS controller, and Expo screen in one atomic commit while keeping build boundaries strict. Choosing **Drizzle ORM** over the initial `README.md` Prisma suggestion removes a major friction point for a RAG product: `pgvector` columns, HNSW (`vector_cosine_ops`) indexes, and Reciprocal Rank Fusion queries combining vector similarity with Postgres `arabic` and `simple` full text dictionaries stay in typed TypeScript and SQL within one Neon PostgreSQL database (basis: `.agents/skills/neon-drizzle/`; https://orm.drizzle.team).

For streaming and background work, **containerized NestJS 12 on Fastify** (`api` and `worker` processes deployed from the same `apps/api` build on Railway EU West with fixed price Railway TCP Redis, avoiding Upstash per command idle BullMQ polling costs) avoids serverless execution caps when parsing `800` page books or holding open SSE streams. Flushing the PostgreSQL outbox immediately on transaction commit with a quiet `30` second `FOR UPDATE SKIP LOCKED` sweep keeps Neon able to suspend when idle. On mobile, Expo SDK `58+` solves historic React Native SSE pain cleanly via WinterCG compliant `expo/fetch` (`response.body.getReader()`), and pairing `POST /v1/conversations/:id/messages` with `GET /v1/generations/:id/events?afterSequence=N` backed by a short lived `15` minute Redis Stream buffer (with Postgres message polling fallback if Redis restarts and active pub/sub stream abort on logout) makes mobile reconnects deterministic after cell drops (basis: https://docs.expo.dev; `docs/architecture/API_STREAMING.md`). Running untrusted PDF (`unpdf`) and EPUB (streaming `yauzl` unzip with byte ratio caps + `fast-xml-parser` with `processEntities: false`) extraction from temporary disk files inside isolated Node `worker_threads` (`2` max concurrent per worker container, `256 MB` V8 heap ceiling, and hard wall clock timeout) prevents zip bombs or malformed files from exhausting RAM or wedging the BullMQ worker process.

Finally, the **dual quota model** reconciles unit economics with accessibility. Paid Android buyers get immediate out of the box AI backed by our OpenAI account (`gpt-4.1-mini` and `text-embedding-3-small`, budgeted under `$0.75` wholesale cost per starter allowance and metered in `UsageLedger`), while free users get a `$0.00` cost to us mode by saving their own free Google AI Studio Gemini key or OpenAI key encrypted with versioned `AES-256-GCM` envelope encryption and `userId:keyId:provider` AAD in Postgres (passing only `keyRecordId` through BullMQ jobs, enforcing a `50 MB` free R2 storage cap, and displaying clear consent that personal free Gemini keys operate under Google AI Studio terms). Pinning `gemini-embedding-001` to `outputDimensionality: 1536` with explicit L2 normalization and `'document' | 'query'` asymmetric task types matches `text-embedding-3-small`'s `1536` vector width in a single Drizzle `vector(1536)` column, while partial HNSW indexes per `embeddingModel` (`pgvector >= 0.8.0` `hnsw.iterative_scan = relaxed_order`), Arabic diacritic/letter normalization before Postgres FTS, and one tap background space reindexing from R2 originals guarantee high bilingual recall without ever mixing incompatible vector spaces (basis: `docs/architecture/INGESTION_PIPELINE.md`; https://ai.google.dev; https://platform.openai.com/docs).

## Supporting evidence: Phase 0 cost ceiling and environment skills audit

### Unit cost baseline (wholesale provider assumptions)

- **Managed Paid Starter Allowance (`< $0.75` wholesale AI ceiling, `1 GB` R2 storage)**:
  - Indexing `5,000` book pages (~`2.5M` tokens) with OpenAI `text-embedding-3-small` costs roughly `$0.05`.
  - Running `350` grounded chat questions or chapter takeaways (~`6,000` input tokens + `800` output tokens each on `gpt-4.1-mini`) costs roughly `$0.50` to `$0.65`.
  - `1 GB` on Cloudflare R2 costs `$0.015/month` with `$0.00` egress fees. Total starter wholesale exposure stays comfortably below `$0.75` per paid download, and heavy readers top up via server verified Google Play quota bundles.
- **Free BYOK Allowance (`$0.00` wholesale AI cost, `50 MB` R2 storage)**:
  - `100%` of LLM and embedding tokens run against the user's encrypted Google Gemini AI Studio (free tier) or OpenAI key (`$0.00` cost to us), bounded by optional user settable monthly token caps.
  - `50 MB` storage cap per free user (~`10` to `25` digital books/notes) costs `< $0.001/month` on R2 (`20` free users per `1 GB`).

### Discovered environment skills summary (seed for `docs/SKILLS_MAP.md`)

- **Workflow skills (`.gemini/config/skills/` and `.agents/skills/`)**: `scope`, `architect`, `audit`, `develop`, `check`, `test`, `debug`, `document`, `sync`, plus helper utilities (`find-skills`, `imprint`, `recover`, `remember`, `review`).
- **Platform plugins and MCPs**:
  - **Expo (`expo` plugin + MCP)**: `expo-overview`, `expo-project-structure`, `expo-router`, `expo-design-system`, `expo-native-ui`, `expo-ui`, `expo-animation`, `expo-data-fetching`, `expo-dev-client`, `eas-app-stores`, `eas-update`, `eas-workflows`, `eas-observe` (governs `apps/mobile`).
  - **Neon (`neon` skills + MCP)**: `neon`, `neon-postgres` (governs database branching, pooled vs direct connections, HNSW tuning, and compute sizing; `neon-auth`, `neon-object-storage`, `neon-functions`, `neon-ai-gateway`, and `neon-realtime` are available in the environment but intentionally bypassed in favor of self hosted Better Auth, R2, NestJS containers, and direct AI adapters).
  - **Cloudflare (`cloudflare` plugin + MCP)**: `cloudflare` (governs R2 bucket setup and CORS/presigned policies; Workers skills are not used for the NestJS container backend).
  - **Sentry (`sentry` plugin)**: `sentry-get-started`, `sentry-instrument`, `sentry-fix-stack-traces`, `sentry-setup-releases`, `sentry-create-alert`, `sentry-debug-issue` (governs mobile and NestJS redacted telemetry).
  - **Newly installed workspace skills (`.agents/skills/`)**: `nestjs` (`nestjs`, `nestjs-feature`, `nestjs-data`, `nestjs-auth`, `nestjs-production`, `nestjs-testing`), `nestjs-best-practices`, `neon-drizzle`, `better-auth-best-practices`, `better-auth-security-best-practices`, `vitest`, and `maestro-mobile-testing`.
  - **Unrelated installed skills (do not invoke for this project)**: `insforge*` skills (BaaS not used in our stack).

## References

**Project sources**:
- `AGENTS.md`: strict TypeScript, modular monolith, Redux Toolkit + RTK Query, vendor interfaces, explicit ingestion state machine, untrusted document fencing, outbox job pattern, and log redaction rules.
- `docs/scope/scope.md`: Tracer Bullet delivery approach, Beta workflow tier, bilingual English and Arabic scope, Android store starter quota + top up bundles, and Feature 1 deliverables.
- `docs/product/PRD.md`: target personas, citation inspection UX, and MVP non goals.
- `docs/architecture/SYSTEM_DESIGN.md`, `API_STREAMING.md`, `DATA_MODEL.md`, `INGESTION_PIPELINE.md`, `RAG_RETRIEVAL.md`, `SECURITY_PRIVACY_COST.md`: baseline module map, SSE event envelope, deletion lifecycle, hybrid retrieval tuning order, and threat controls.
- Installed workspace skills in `.agents/skills/`: `nestjs`, `nestjs-best-practices`, `neon-drizzle`, `better-auth-best-practices`, `better-auth-security-best-practices`, `vitest`, and `maestro-mobile-testing`.

**Practices & standards**:
- Transactional outbox pattern for atomic database state transitions and queue job publishing.
- Reciprocal Rank Fusion (RRF) for parameter free hybrid vector and lexical score merging.
- Envelope encryption (`AES-256-GCM` with per record data encryption keys wrapped by a master key) for stored third party credentials.
- Prompt privilege separation and untrusted evidence fencing against indirect prompt injection (OWASP LLM01).
- Single region compute and storage co location for data residency and low retrieval tail latency.

**Links** (web verified during Stage c landscape check):
- Expo Documentation (`expo/fetch` streaming, `expo-router`, `expo-sqlite`): https://docs.expo.dev
- NestJS Documentation (v12 modular architecture and Fastify adapter): https://nestjs.com
- Drizzle ORM Documentation (PostgreSQL and `pgvector` HNSW indexes): https://orm.drizzle.team
- Neon Postgres Documentation (branching and `pgvector`): https://neon.tech
- Cloudflare R2 Documentation (S3 compatible private object storage): https://developers.cloudflare.com/r2
- AWS SDK for JavaScript v3 (S3 presigned URLs): https://docs.aws.amazon.com
- OpenAI Platform Documentation (`gpt-4.1-mini`, `text-embedding-3-small`, structured outputs): https://platform.openai.com/docs
- Google AI for Developers (`gemini-2.5-flash`, `gemini-embedding-001` dimensionality): https://ai.google.dev
- BullMQ Documentation (Redis queues, retries, worker concurrency): https://docs.bullmq.io
- UnJS (`unpdf` PDF extraction): https://unjs.io
