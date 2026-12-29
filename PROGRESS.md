# AI Companion Progress Tracker

## Current status
- [x] Phase 0: Stack and architecture spec (`Spec 0001`) deliberated, cross checked, and approved
- [ ] Foundation 1: Stack and architecture monorepo scaffold (`in-progress`, built and ready for `/check verify` and `/test`)
- [ ] Foundation 2: Coding standards and tooling (`/audit` and lint/format/CI)
- [ ] Foundation 3: Data model (`/architect data model`)
- [ ] Foundation 4: Design system and bilingual UI foundation (`/architect design system and bilingual UI foundation`)
- [ ] Slice 1: Core knowledge thread (Account sign in and private spaces, Thin note upload and indexing, Grounded streaming chat and citations)
- [ ] Slice 2: Book ingestion for PDF and EPUB
- [ ] Slice 3: Conversation history, saved bookmarks, and bilingual semantic search
- [ ] Slice 4: Chapter takeaways and spaced repetition flashcards
- [ ] Slice 5: Usage quotas, Google Play top up bundles, complete deletion, and personal data export

## Phase 0 stack decisions recorded in Spec 0001
- [x] Target user and bilingual scope: English and Arabic active reading and memory companion for books, documents, and notes (`docs/scope/scope.md`)
- [x] MVP supported file formats and upload limits: `TXT` and `MD` in Slice 1, digital `PDF` and `EPUB` in Slice 2 (`50 MB` and `800` pages max; scanned OCR and `DOCX` explicitly deferred)
- [x] AI chat and embedding strategy: Managed OpenAI (`gpt-4.1-mini`, `text-embedding-3-small` `1536` dims) plus `$0.00` cost Free BYOK mode supporting user Google Gemini AI Studio (`gemini-2.5-flash`, L2 normalized `gemini-embedding-001` `1536` dims) or OpenAI keys
- [x] Vector and lexical retrieval: Neon PostgreSQL `17` with Drizzle ORM, `pgvector >= 0.8.0` partial HNSW (`hnsw.iterative_scan`), and Arabic normalized Postgres full text search via Reciprocal Rank Fusion
- [x] Object storage provider: Cloudflare R2 (`eu` bucket jurisdiction) via AWS S3 SDK v3 + local MinIO in Docker
- [x] SSE streaming feasibility in Expo: Solved via Expo SDK `58+` `expo/fetch` `ReadableStream` paired with `15` minute Redis Stream sequence cursor replay
- [x] Data residency, retention, and deletion policy: EU co location (Railway EU West, Neon Frankfurt, R2 `eu`), explicit user consent disclosure for external free tier BYOK keys, immediate search hide on delete, and hard storage/vector purge within `24` hours
- [x] Quotas and cost ceilings: Paid starter `< $0.75` wholesale AI ceiling + `1 GB` storage + Google Play verified top up bundles; Free BYOK `$0.00` AI cost + `50 MB` storage + user settable token caps
- [x] Repository layout: Single `pnpm` hoisted monorepo (`apps/mobile`, `apps/api`, `packages/shared`)
- [x] Mobile target: Expo Development Builds validated Android first with iOS compatible native libraries
- [x] Language and RTL scope: Bilingual English (`LTR`) and Arabic (`RTL`) from Foundation upward

## Session log

### 2026-12-26 to 2026-12-29
- Completed `/architect stack and architecture`, ran independent cross check, resolved 8 load bearing completeness items, and ratified [Spec 0001](docs/specs/0001-stack-and-architecture/index.md) ([rationale](docs/specs/0001-stack-and-architecture/rationale.md)) and [ADR 0001](docs/adr/0001-stack-and-architecture.md).
- Installed verified workspace Agent Skills in `.agents/skills/` (`nestjs*`, `nestjs-best-practices`, `neon-drizzle`, `better-auth*`, `vitest`, `maestro-mobile-testing`) and created [docs/SKILLS_MAP.md](docs/SKILLS_MAP.md).
- Scaffolded the runnable monorepo skeleton (`packages/shared`, `apps/api`, `apps/mobile`, `docker-compose.yml`), all `10` `Symbol` vendor port interfaces with offline stubs and `why` boundary comments, and [docs/learning/01-stack-question-bank.md](docs/learning/01-stack-question-bank.md).
- Next actions: verify and test Feature 1 (`/check verify stack and architecture`, `/test stack and architecture`), then move to Feature 2 (`/audit` and tooling) and Feature 3 (`/architect data model`).
