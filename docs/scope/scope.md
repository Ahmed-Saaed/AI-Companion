# Scope: AI Companion

A bilingual (English and Arabic) mobile personal knowledge and memory companion for books, documents, and notes. You upload your sources into private spaces, ask grounded questions with verifiable citations, distill chapter takeaways, and retain what you learn through daily spaced repetition cards, sold as a paid Android app with a starter quota and optional in app quota bundles.

**Build approach:** Tracer Bullet (build each slice end to end through database, backend, and mobile screen so every slice works for real).
**Workflow:** Beta (after develop, run check verify on the real app, then test). The project default level of rigor. `/architect` is the recommended first stop for a feature with a real decision, but skippable when you already know the build. Any feature can carry its own tag (e.g. `· GA`) to do more or less.

_These are recommendations to keep your build orderly, not requirements. Skip anything that does not fit: if you already know how to build a feature, use `/develop` and skip `/architect`. You decide when a feature is `done`._

## At a glance

| # | Feature | Phase | Status |
|---|---------|-------|--------|
| 1 | Stack and architecture | Foundation | done |
| 2 | Coding standards and tooling | Foundation | done |
| 3 | Data model | Foundation | done |
| 4 | Design system and bilingual UI foundation | Foundation | done |
| 5 | Account sign in and private spaces | Slice 1 | done |
| 6 | Thin note upload and indexing | Slice 1 | done |
| 7 | Grounded streaming chat and citations | Slice 1 | done |
| 8 | Book ingestion for PDF and EPUB | Slice 2 | done |
| 9 | Conversation history and saved bookmarks | Slice 3 | in-progress |
| 10 | Bilingual semantic search | Slice 3 | done |
| 11 | Chapter and topic takeaways | Slice 4 | planned |
| 12 | Spaced repetition flashcards and daily review | Slice 4 | planned |
| 13 | Usage quotas and store top up bundles | Slice 5 | planned |
| 14 | Complete deletion and personal data export | Slice 5 | planned |

## Foundations

### 1. Stack and architecture · done
Decide the mobile, backend, database, vector, storage, queue, streaming, and AI provider interfaces for Phase 0, map available project skills, and scaffold a runnable project skeleton.
**Done when:** Phase 0 architecture decisions and provider interfaces are recorded in a spec, the empty mobile and backend scaffolds boot and build locally, `why` notes explain the module boundaries in code, and `docs/learning/01-stack-question-bank.md` is written with collapsible self quiz answers.
- [x] Decide the stack (spec): `/architect stack and architecture`
- [x] Scaffold from the decision: `/develop stack and architecture`
- [x] Verify it: `/check verify stack and architecture`
- [x] Test it: `/test stack and architecture`
spec [0001](../specs/0001-stack-and-architecture/index.md) · code in `./`

### 2. Coding standards and tooling · done
Capture strict typing, untrusted content boundaries, deep `why` code comment rules, and per slice collapsible `question-bank.md` rules into root `AGENTS.md`, then install lint, format, `pre-commit` hooks, and continuous integration checks.
**Done when:** root `AGENTS.md` reflects the real scaffold and learning rules, lint and format checks pass automatically, and `docs/learning/02-tooling-question-bank.md` is written with collapsible self quiz answers.
- [x] Capture conventions + tooling choices: `/audit`
- [x] Install the tooling: `/develop tooling`
- [ ] Check it runs clean: `/test` *(skipped)*
code in `./` (`eslint.config.mjs`, `.prettierrc.json`, `.husky/pre-commit`, `.github/workflows/ci.yml`)

### 3. Data model · done
Define the core entities, indexes, and ownership rules for users, private knowledge spaces, books and documents, chapter aware chunks and multilingual vectors, cited conversations, takeaways, spaced repetition cards, usage ledger, and quota bundles.
**Done when:** migrations apply cleanly and support every planned slice without breaking changes, `why` notes explain every relation, constraint, and vector index in the schema code, and `docs/learning/03-data-model-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect data model`
- [x] Build it: `/develop data model`
  - [x] Add shared `UUIDv7` helper, database error codes, and Drizzle + `tsx` migration tooling (`AC-1`, `AC-8`)
  - [x] Write the seven modular Drizzle schema files (`25` tables, composite tenant FKs, bilingual FTS, partial HNSW indexes, `why` comments) and generate `0000`/`0001` SQL migrations (`AC-1` to `AC-7`, `AC-9`)
  - [x] Wire `@Global()` `DatabaseModule`, `withTransaction`, `mapPgError`, `/ready` database check, and idempotent `db:seed` (`AC-8`)
  - [x] Run real PostgreSQL `pgvector:pg17` integration tests and write `docs/learning/03-data-model-question-bank.md` (`AC-1` to `AC-9`)
- [x] Verify it: `/check verify data model`
- [x] Test it: `/test data model`
spec [0002](../specs/0002-data-model/index.md) · code in `apps/api/src/infrastructure/database/` (`apps/api/drizzle/`, `packages/shared/src/id.ts`)

### 4. Design system and bilingual UI foundation · done
Establish the calm editorial library look, accessible typography, theme tokens, base UI components, and full English and Arabic localization with native right to left layout mirroring from day one.
**Done when:** `design.md` defines type, color, spacing, and states, base components switch cleanly between English left to right and Arabic right to left with proper keyboard and focus behavior, `why` notes explain layout decisions in code, and `docs/learning/04-design-system-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect design system and bilingual UI foundation`
- [x] Build it: `/develop design system and bilingual UI foundation`
  - [x] Author `docs/ux/design.md`, install Expo SDK 58 dependencies, and configure dark splash in `app.json` (`AC-1`, `AC-2`, `AC-4`, `AC-5`, `AC-7`)
  - [x] Wire synchronous `expo-sqlite` preference storage, `ThemeProvider`, root provider hierarchy, and `i18next` live RTL bilingual engine (`AC-2`, `AC-3`, `AC-4`, `AC-5`, `AC-7`, `AC-8`)
  - [x] Build the base editorial component kit in `apps/mobile/src/shared/ui/` with `48dp` touch targets, `StatusBadge`, `CitationChip`, and `@expo/ui` `BottomSheet` (`AC-6`, `AC-7`, `AC-8`)
  - [x] Upgrade the foundation screen into the Bilingual Design System Showcase, wire mobile Vitest into `pnpm test`, and write `docs/learning/04-design-system-question-bank.md` (`AC-9`)
- [ ] Verify it: `/check verify design system and bilingual UI foundation` *(skipped)*
- [ ] Test it: `/test design system and bilingual UI foundation` *(skipped)*
spec [0003](../specs/0003-design-system-bilingual-ui/index.md) · code in `apps/mobile/src/` (`docs/ux/design.md`, `apps/mobile/src/core/theme/`, `apps/mobile/src/core/i18n/`, `apps/mobile/src/core/storage/`, `apps/mobile/src/shared/ui/`, `apps/mobile/src/features/foundation/`)

## Slice 1: Core knowledge thread

### 5. Account sign in and private spaces · done · GA
Authenticate the user, manage secure sessions, and let them create, rename, and archive private knowledge spaces with strict per user authorization on every request in English and Arabic.
**Done when:** a user can sign in and manage private spaces on mobile, automated horizontal privilege tests prove one user can never read another user's space, `why` notes explain every auth guard, and `docs/learning/05-auth-spaces-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect account sign in and private spaces`
- [x] Build it: `/develop account sign in and private spaces`
  - [x] Add shared profile, `SpaceDto`, `VALID_EMBEDDING_MODEL_PAIRS`, and limit Zod contracts in `packages/shared` (`AC-1`)
  - [x] Wire Better Auth (`expo()` plugin, raw Fastify `/api/auth/*`, Redis rate limits, `EmailSenderPort`, audit hooks), global `AuthGuard`, `/v1/me`, and `/v1/spaces` in `apps/api` (`AC-2` to `AC-6`)
  - [x] Wire `@better-auth/expo`, in memory RTK Query `Cookie`/`401` wipe, and bilingual `(auth)` and `(app)` Spaces and Account screens in `apps/mobile` (`AC-7`, `AC-8`)
  - [x] Run PostgreSQL horizontal privilege, concurrency, and rate limit integration tests, mobile tests, Maestro flow, and write `docs/learning/05-auth-spaces-question-bank.md` (`AC-6`, `AC-8`, `AC-9`)
- [x] Verify it: `/check verify account sign in and private spaces`
- [x] Test it: `/test account sign in and private spaces`
- [ ] Review it (fresh model): `/check review account sign in and private spaces` *(skipped)*
- [x] Document it: `/document account sign in and private spaces`
spec [0004](../specs/0004-account-sign-in-private-spaces/index.md) · code in `packages/shared/src/`, `apps/api/src/modules/{auth,users,spaces}/`, `apps/api/src/infrastructure/{email,redis}/`, `apps/mobile/src/{app,core/auth,core/api,core/store,features/{auth,spaces,account}}/`

### 6. Thin note upload and indexing · done
Prove the ingestion pipe end to end with plain text and Markdown files: validate file signatures server side, store files privately, chunk and generate multilingual embeddings in an idempotent background job, and display live processing states.
**Done when:** a user can upload a plain text or Markdown source in English or Arabic and watch it move cleanly from uploaded through indexed (or retryable failed), `why` notes explain idempotency and chunk boundaries, and `docs/learning/06-thin-ingestion-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect thin note upload and indexing`
- [x] Build it: `/develop thin note upload and indexing`
  - [x] Add shared failure codes, closed document and chunk Zod contracts, language detection, Arabic normalizer, `AI_PROVIDER_MODE`, and `ApiExceptionFilter` details passthrough (`AC-1`, `AC-3`)
  - [x] Implement live `S3ObjectStorageAdapter`, strict `IngestionValidationService`, and `DocumentsModule` endpoints (`upload-url`, `finalize`, `POST /notes`, list, detail, chunks, `retry`, `DELETE`) with locked quota checks (`AC-2`, `AC-3`, `AC-4`, `AC-7`)
  - [x] Wire `MarkdownChunkerService`, OpenAI and Gemini embedding adapters, Redis woken `OutboxRelayService`, and BullMQ ingestion and purge processors in `worker.ts` (`AC-5`, `AC-6`, `AC-7`)
  - [x] Build bilingual Space Library, Add Note sheet (Expo SDK 58 `File`/`UploadTask` + Quick Note drafts), duplicate dialog, and Note Detail with Chunk Preview in `apps/mobile`, then run PostgreSQL, MinIO, Redis, and unit tests plus `docs/learning/06-thin-ingestion-question-bank.md` (`AC-8`, `AC-9`)
- [x] Verify it: `/check verify thin note upload and indexing`
- [x] Test it: `/test thin note upload and indexing`
spec [0005](../specs/0005-thin-note-upload-indexing/index.md) · code in `packages/shared/src/`, `apps/api/src/{infrastructure/{storage,outbox,ai},modules/{documents,ingestion}}/`, `apps/mobile/src/{app/(app)/spaces/[spaceId],features/documents,core/i18n/locales/*/documents.json}`

### 7. Grounded streaming chat and citations · done
Complete the walking skeleton loop: retrieve authorized chunks from the selected space, fence untrusted source text against prompt injection, stream a grounded answer (or state clearly when evidence is missing), and let the user tap any citation to inspect the exact source passage.
**Done when:** a user asks a question and sees smooth incremental streaming with tappable citations backed by an initial retrieval evaluation dataset, reconnects recover cleanly from network drops, `why` notes explain prompt fencing and stream recovery, and `docs/learning/07-streaming-rag-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect grounded streaming chat and citations`
- [x] Build it: `/develop grounded streaming chat and citations`
  - [x] Add shared chat DTOs, closed failure codes, `1` based SSE schemas, `RAG_CONFIG`, port extensions, and additive Drizzle migration `0002` (`AC-1`, `AC-2`)
  - [x] Implement `PostgresHybridRetrievalAdapter` (literal HNSW branches + bilingual RRF), `RagPromptAssembler` (full XML fencing), `CitationMarkerFilter` (`[INSUFFICIENT_EVIDENCE]` + `[n]` verification), and text sensitive offline stubs (`AC-4`, `AC-5`, `AC-9`)
  - [x] Implement OpenAI and Gemini streaming adapters, `RedisStreamBufferAdapter` (dedicated duplicated `ioredis` connections, `15` min TTL, abort flags), and `ChatModule` conversations, raw Fastify SSE, replay, and cancel endpoints (`AC-3`, `AC-6`, `AC-7`)
  - [x] Build bilingual mobile `Chat` tab (`apps/mobile/src/app/(app)/spaces/[spaceId]/chat.tsx`), `expo/fetch` SSE reconnect + Redux `chatStreamSlice`, `(userId, spaceId)` drafts, inline `[1]` + `CitationChip` + scrollable `BottomSheet`, then run bilingual `rag-eval-v1.json` CI evals, Postgres/Redis integration tests, Maestro flow, and write `docs/learning/07-streaming-rag-question-bank.md` (`AC-8`, `AC-9`)
- [x] Verify it: `/check verify grounded streaming chat and citations`
- [x] Test it: `/test grounded streaming chat and citations`
spec [0006](../specs/0006-grounded-streaming-chat-citations/index.md) · code in `packages/shared/src/`, `apps/api/src/{infrastructure/{ai,retrieval,streaming},modules/chat}/`, `apps/api/drizzle/0002_chat_rag_columns.sql`, `apps/mobile/src/{app/(app)/spaces/[spaceId]/chat.tsx,core/store/chat-stream.slice.ts,features/chat,core/i18n/locales/*/chat.json}`

## Slice 2: Books and rich ingestion

### 8. Book ingestion for PDF and EPUB · done
Thicken ingestion to handle full length digital PDF books and EPUB ebooks with chapter, section, and page provenance, upload progress and cancellation, clear detection of image only scanned PDFs, parser resource limits, and a push notification when a long book finishes indexing.
**Done when:** multi chapter PDF and EPUB books index reliably with accurate page and chapter citations, scanned image PDFs fail gracefully with a clear message, background completion sends a push notification, `why` notes explain parser safety limits, and `docs/learning/08-book-ingestion-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect book ingestion for PDF and EPUB`
- [x] Build it: `/develop book ingestion for PDF and EPUB`
  - [x] Clean up duplicate chat schemas in `packages/shared`, add book/push contracts and parser limits, extend ports, and apply additive Drizzle migration `0003` (`AC-1`, `AC-2`)
  - [x] Implement `O(1)` streaming `inspectAndHashObject`, extend `upload-url`/`finalize`/`listDocuments`/`DELETE` (`storage_accounted` + `LATERAL` progress), and project `COALESCE(title, original_filename)` + `pageEnd` in chat retrieval (`AC-2`, `AC-3`, `AC-5`)
  - [x] Build isolated `worker_threads` PDF (`pdfjs-dist` + CMaps) and EPUB (`yauzl` + `fast-xml-parser` + `htmlparser2` + Arabic NFKC) parsers, incremental chapter/page chunking, stage `progress_percent`, and durable `r2_only` purge on invalid file failures (`AC-4`, `AC-5`)
  - [x] Wire `NotificationModule` (`expo-server-sdk` + stub), `PUT /v1/me/push-tokens`, `POST /v1/me/push-tokens/unregister`, `GET /v1/me` toggle state, and `notification-push` BullMQ worker with `DeviceNotRegistered` pruning (`AC-6`)
  - [x] Extend bilingual mobile Add Source sheet (`*/*` picker + progress/cancel), library/detail/chunk/chat provenance UI, `expo-notifications` contextual prompt, Account Settings toggle, pre Sign Out unregister, tests, and `docs/learning/08-book-ingestion-question-bank.md` (`AC-7`, `AC-8`, `AC-9`)
- [ ] Verify it: `/check verify book ingestion for PDF and EPUB` *(skipped native UI; backend/DB verified)*
- [x] Test it: `/test book ingestion for PDF and EPUB`
spec [0007](../specs/0007-book-ingestion-pdf-epub/index.md) · code in `packages/shared/src/`, `apps/api/src/{infrastructure/{parser,notifications,storage,retrieval},modules/{documents,ingestion,users,chat}}/`, `apps/api/drizzle/0003_book_ingestion_and_push.sql`, `apps/mobile/src/{app/_layout.tsx,core/notifications,features/{documents,account,chat},shared/ui/citation-chip.tsx}`

## Slice 3: Discovery and saved knowledge

### 9. Conversation history and saved bookmarks · in-progress
Let users revisit past conversation threads per space, keep unsent message drafts safe locally across app restarts, and save valuable cited answers or book passages into a personal saved knowledge collection.
**Done when:** past threads paginate smoothly without loading huge histories into memory, unsent drafts survive app backgrounding, saved items link back to their original citations in English and Arabic, `why` notes explain local cache rules, and `docs/learning/09-history-saved-question-bank.md` is written with collapsible self quiz answers.
- [x] Build it: `/develop conversation history and saved bookmarks`
  - [x] Add shared conversation management and saved bookmark Zod contracts, error codes, and limits (`AC-1`)
  - [x] Implement conversation rename/delete and `SavedModule` CRUD + cursor pagination with cross tenant checks (`AC-2`, `AC-3`)
  - [x] Build mobile paginated conversation history, per thread draft persistence, bookmarking actions, and bilingual `SavedLibraryScreen` (`AC-4`, `AC-5`)
  - [x] Run shared, API, and mobile tests, typecheck, lint, and write `docs/learning/09-history-saved-question-bank.md` (`AC-6`)
- [ ] Verify it: `/check verify conversation history and saved bookmarks`
- [x] Test it: `/test conversation history and saved bookmarks`
spec [0008](../specs/0008-conversation-history-saved-bookmarks/index.md) (assumed decision) · code in `packages/shared/src/`, `apps/api/src/modules/{chat,saved}/`, `apps/mobile/src/{app/(app)/saved.tsx,features/{chat,saved,documents,spaces},core/i18n/locales/*/saved.json}`

### 10. Bilingual semantic search · done
Let users search across books and notes in a knowledge space by concept or exact term in English and Arabic, even when they do not remember the exact wording, and open the matching chapter or passage directly.
**Done when:** concept and exact term queries return authorized ranked excerpts with book, chapter, and page metadata, evaluation tests confirm bilingual recall quality, `why` notes explain ranking choices, and `docs/learning/10-semantic-search-question-bank.md` is written with collapsible self quiz answers.
- [x] Design it (spec): `/architect bilingual semantic search`
- [x] Build it: `/develop bilingual semantic search`
  - [x] Add shared search contracts, `SEARCH_CONFIG`, additive chunk window query schemas, and parameterized `VectorRetrievalPort` (`AC-1`, `AC-3`, `AC-6`)
  - [x] Extract `AiCredentialResolverService` and build `SearchModule` (hybrid/exact retrieval, Arabic excerpt highlighting, fail open Redis cache, `usage_ledger`, exact fallback) plus `aroundOrdinal`/`beforeOrdinal` chunk windowing (`AC-2` to `AC-6`)
  - [x] Build bilingual mobile Space Search screen, `expo-sqlite` recent queries with session wipe, Passage Inspector (Jump to source, Save bookmark, Ask in chat), and Document Detail `aroundOrdinal` highlight (`AC-7`, `AC-8`)
  - [x] Run unit, PostgreSQL integration, and bilingual `search-eval-v1.json` tests and write `docs/learning/10-semantic-search-question-bank.md` (`AC-9`)
- [ ] Verify it: `/check verify bilingual semantic search` *(skipped native UI; backend/DB verified)*
- [x] Test it: `/test bilingual semantic search`
spec [0009](../specs/0009-bilingual-semantic-search/index.md) · code in `packages/shared/src/`, `apps/api/src/{infrastructure/{ai,ports,retrieval},modules/{search,documents,chat,auth}}/`, `apps/api/evals/search-eval-v1.json`, `apps/mobile/src/{app/(app)/spaces/[spaceId]/search.tsx,features/{search,documents,chat},core/{auth,i18n}}/`

## Slice 4: Active memory

### 11. Chapter and topic takeaways · needs a decision
Distill a book chapter or uploaded document into structured core ideas, mental models, and key takeaways, with every point anchored to real citations from the text rather than ungrounded model summary.
**Done when:** a user can generate, read, and save cited chapter or document takeaways in English or Arabic without fabricating unsupported claims, `why` notes explain long chapter context budgeting, and `docs/learning/11-takeaways-question-bank.md` is written with collapsible self quiz answers.
- [ ] Design it (spec): `/architect chapter and topic takeaways`

### 12. Spaced repetition flashcards and daily review · needs a decision
Turn saved bookmarks, chapter takeaways, or cited passages into active recall flashcards (prompt, grounded answer, and source link), schedule reviews automatically right before forgetting sets in, and send optional daily review push reminders.
**Done when:** a user can create or generate grounded cards from their sources, complete a daily review session that updates card intervals accurately, manage reminder notifications, read `why` notes on the scheduling math in code, and study `docs/learning/12-spaced-repetition-question-bank.md` with collapsible self quiz answers.
- [ ] Design it (spec): `/architect spaced repetition flashcards and daily review`

## Slice 5: Store quotas and privacy

### 13. Usage quotas and store top up bundles · needs a decision · GA
Meter ingestion pages, tokens, and estimated provider cost per user, enforce the starter allowance included with the paid Android store download, display clear usage progress, and verify in app quota bundle purchases server side to add capacity safely.
**Done when:** requests stop gracefully when quota is reached, duplicate purchase receipts are handled idempotently without double crediting, usage meters render clearly in English and Arabic, `why` notes explain ledger safety and receipt verification, and `docs/learning/13-quotas-bundles-question-bank.md` is written with collapsible self quiz answers.
- [ ] Design it (spec): `/architect usage quotas and store top up bundles`

### 14. Complete deletion and personal data export · needs a decision · GA
Guarantee that deleting a book, a space, or an entire user account removes original storage files, extracted chunks, vectors, takeaways, flashcards, and caches, and allow users to export their saved knowledge and flashcards for store privacy compliance.
**Done when:** deleted sources immediately disappear from search and chat and finish full background storage and vector purge with retry safety, account deletion and data export meet mobile store rules, `why` notes explain transactional purge stages, and `docs/learning/14-deletion-export-question-bank.md` is written with collapsible self quiz answers.
- [ ] Design it (spec): `/architect complete deletion and personal data export`

## Deferred
Out of scope for the first release pass, kept here so the plan stays honest.
- **Grounded recall quizzes and explain it back coach**: free text self testing graded against cited book passages · needs a decision
- **Daily knowledge resurfacer**: cross book connection feed that pairs older highlights with new uploads · needs a decision
- **Scanned book OCR and camera page capture**: text recognition for image only PDFs and photos of paper book pages · needs a decision
- **Word DOCX ingestion**: office document extraction and formatting normalization · needs a decision
- **iOS store release and billing parity**: Apple store packaging and in app quota bundle verification · needs a decision · GA
- **Public marketing site and telemetry**: web landing page, legal pages, and production crash analytics · needs a decision

## Legend

**The decision box.** Every feature with an open technical or design choice carries one task whose label ends with `(spec)`. Its wording varies (`Design it (spec)` normally, `Decide the stack (spec)` on Stack and architecture), so skills locate it by that `(spec)` suffix, never by an exact label. Every other box is an execution box and `/architect` never ticks one.

**Feature lifecycle**: the scope updates as a feature moves; each row is what it shows and who sets it:

| State | Set by | The feature shows |
|---|---|---|
| `planned` · needs a decision | `/scope` | one box: `Design it (spec): /architect <feature>` |
| `in-progress` (designed) | **`/architect` at spec capture** | `Design it` ticked; spec linked; `Build it: /develop <feature>` + **2 to 5 milestones**; the tier's closing boxes (`Verify it` Alpha+, `Test it` Beta+, `Review it` + `Document it` GA); any surfaced follow up enrolled |
| `in-progress` (building) | `/develop` | milestone boxes tick one by one; code pointer filled |
| `in-progress` (verified) | `/check verify` | `Build it` + milestones ticked; `Verify it` ticked |
| `done` | **you, when you decide it is** (any skill sets it when you say so); `/sync` reconciles | boxes you ran ticked, skipped ones marked skipped; the tier's last stage (`Prototype` after `/develop`, `Alpha` after `/check verify`, `Beta` and `GA` after `/test`) is the suggested point to call it done; `/sync` captures conventions |

- **Next step** = the first unticked box (always a command or a tracked milestone).
- **needs a decision** = run `/architect` first; otherwise straight to `/develop` (or `/audit` for standards and tooling). The tag drops once the spec is captured.
- **Atomic build tasks live in the spec's `## Build plan`, not here**: the scope carries only the milestone rollup.
- **Status** `planned` moves to `in-progress` then `done`, plus `existing` (built before the workflow) and `dropped` (removed from scope, kept for history).
- **Approach tag** beside a heading (e.g. `· Facade`) overrides the project default for that feature; no tag inherits it.
- **Workflow tier tag** beside a heading (e.g. `· GA`, `· Prototype`) sets that one feature's rigor above or below the project default; no tag inherits the default. It decides the feature's check boxes and each skill's next suggestion.
- **Workflow** (header line) is the project default, what runs after `/develop`: **Prototype** = nothing (trust develop's own build time self check); **Alpha** = `/check verify`; **Beta** = `/check verify` then `/test`; **GA** = adds a fresh model `/check review` then `/document`. A feature built on an unratified decision (an `Assumed` spec) stays flagged, but that never blocks `done`.
- **Pointer line** (`spec <n> · code in <path>`): the spec link added by `/architect`, the code path by `/develop`.
