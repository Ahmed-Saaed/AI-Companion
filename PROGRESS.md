# AI Companion Progress Tracker

## Current status
- [x] Phase 0: Stack and architecture spec (`Spec 0001`) deliberated, cross checked, and approved
- [x] Foundation 1: Stack and architecture monorepo scaffold (`done`, verified and `31/31` tests passing)
- [x] Foundation 2: Coding standards and tooling (`done`, `/audit`, ESLint 9, Prettier, Husky + `lint-staged`, GitHub Actions CI)
- [x] Foundation 3: Data model (`done`, `Spec 0002` `Accepted`, verified and `40/40` API + `9/9` shared tests green)
- [x] Foundation 4: Design system and bilingual UI foundation (`done`, `Spec 0003` `Accepted`, `19/19` mobile Vitest tests, `pnpm typecheck`, `pnpm lint`, and `pnpm format:check` passing)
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
- Completed Feature 2 `/audit` and `/develop tooling`: added workspace `AGENTS.md` files (`apps/api`, `packages/shared`), `CLAUDE.md` pointers, updated root and mobile `AGENTS.md` with stack, Tracer Bullet approach, learning rules, and skills, configured ESLint 9 flat config, Prettier, Husky + `lint-staged`, `.github/workflows/ci.yml`, and [docs/learning/02-tooling-question-bank.md](docs/learning/02-tooling-question-bank.md).
- Completed `/architect data model`, ran an independent cross check on a separate model, resolved all six load bearing findings (`25` tables, composite tenant FKs, citation safe `document_chunk_embeddings`, pre flight quota reservation holds, detached `deletion_jobs`, and `readinessResponseSchema` parity), and linked [Spec 0002](docs/specs/0002-data-model/index.md) ([rationale](docs/specs/0002-data-model/rationale.md)) into `docs/scope/scope.md`.
- Completed `/architect design system and bilingual UI foundation`, installed `.agents/skills/i18next-localization/`, ran an independent cross check on a separate model, resolved all 6 completeness gaps and 7 soundness findings (WCAG AA contrast tokens, status soft fill tokens, `@expo/ui` `RNHostView` sheet hosting, live RTL hardening, dark splash config, Android font padding, React Compiler `useTranslation()`, and mobile Vitest wiring), and linked [Spec 0003](docs/specs/0003-design-system-bilingual-ui/index.md) ([rationale](docs/specs/0003-design-system-bilingual-ui/rationale.md)) into `docs/scope/scope.md`.
- Built Foundation 4 (`Spec 0003`) in `/develop design system and bilingual UI foundation`: authored [docs/ux/design.md](docs/ux/design.md), installed Expo SDK 58 bilingual and UI packages, configured dark native splash in `apps/mobile/app.json`, implemented synchronous `expo-sqlite/kv-store` preference persistence, `ThemeProvider` with WCAG AA light/dark tokens and `3000ms` font fallback, `i18next` bilingual engine with Arabic six form plurals and Western numerals, 13 editorial UI primitives in `apps/mobile/src/shared/ui/` (including `@expo/ui` `BottomSheet`), the Bilingual Design System Showcase, `19/19` mobile Vitest unit tests wired into root `pnpm test`, and [docs/learning/04-design-system-question-bank.md](docs/learning/04-design-system-question-bank.md).
- Completed `/architect thin note upload and indexing` (Feature 6), ran an independent cross check on a separate model, resolved all 7 completeness gaps and 7 soundness findings (closed DTOs and error codes, `EXISTS(ingestion_jobs)` storage decrement safety, `AI_PROVIDER_MODE` decoupling, retry safe BullMQ re entry, per batch `usage_ledger`, `ApiExceptionFilter` `details` passthrough, and Expo SDK 58 `File`/`UploadTask`), and linked [Spec 0005](docs/specs/0005-thin-note-upload-indexing/index.md) ([rationale](docs/specs/0005-thin-note-upload-indexing/rationale.md)) into `docs/scope/scope.md`.
- Next actions: build Feature 5 (`/develop account sign in and private spaces`) and then Feature 6 (`/develop thin note upload and indexing`).
