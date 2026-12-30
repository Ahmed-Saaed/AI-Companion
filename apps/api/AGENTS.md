# apps/api

## Overview

This workspace is the NestJS 12 backend modular monolith on Fastify (`@ai-companion/api`). It runs both the HTTP and Server Sent Events API (`src/main.ts`) and the headless background worker (`src/worker.ts`) for ingestion, outbox relay, and deletion jobs.

## Key files

| File | Owns |
|---|---|
| `src/main.ts` | Fastify HTTP server bootstrap, `/v1/*` API prefix, graceful shutdown |
| `src/worker.ts` | Headless `NestFactory.createApplicationContext` worker entrypoint |
| `src/app.module.ts` | Root HTTP Nest module wiring config, stubs or live adapters, and domain modules |
| `src/worker.module.ts` | Root worker Nest module for background queues and outbox processing |
| `src/config/env.schema.ts` | Zod environment validation schema for API and worker startup |
| `src/infrastructure/ports/` | Ten `Symbol.for(...)` injection tokens and pure TypeScript vendor port interfaces |
| `src/infrastructure/stubs/infrastructure-stubs.module.ts` | Deterministic offline stub bindings for local dev and CI without external API keys |
| `src/common/filters/api-exception.filter.ts` | Standard typed JSON error envelope mapper |
| `src/modules/health/health.controller.ts` | `@nestjs/terminus` `/health` and `/ready` probes |
| `src/modules/auth/AGENTS.md` | Better Auth Fastify mount, global `AuthGuard`, and auth security invariants |
| `src/modules/spaces/spaces.service.ts` | Per user private spaces CRUD, `FOR UPDATE` 20 space cap, and `404` non enumeration |
| `src/modules/documents/documents.service.ts` | Presigned upload URLs, streaming `finalize`, `storage_accounted` quota accounting, and chunk previews |
| `src/modules/ingestion/document-ingestion.service.ts` | Retry safe BullMQ ingestion, incremental book/note chunking, progress tracking, and `r2_only` purge |
| `src/modules/chat/chat.service.ts` | Grounded hybrid RAG, XML prompt fencing, Redis Stream SSE replay, and conversation management |
| `src/modules/saved/saved.service.ts` | Cursor paginated saved bookmarks over assistant messages and chunks with `ON DELETE SET NULL` survival |
| `src/modules/search/search.service.ts` | Bilingual hybrid and exact space search, Arabic NFKC excerpt highlighting, fail open Redis vector cache, and exact fallback |
| `src/infrastructure/ai/ai-credential-resolver.service.ts` | Shared BYOK and managed credential resolution for chat and search (`409 BYOK_KEY_REQUIRED`) |
| `src/infrastructure/parser/isolated-document-parser.adapter.ts` | Fresh `worker_threads` PDF (`pdfjs-dist` + CMaps) and EPUB (`yauzl` + `fast-xml-parser` + `htmlparser2`) parser |
| `src/infrastructure/notifications/expo-push-notification.adapter.ts` | Batch Expo Push delivery with `DeviceNotRegistered` token pruning |
| `src/infrastructure/email/email.module.ts` | `EmailSenderPort` selecting Resend in production/live or `ConsoleEmailSenderStub` in dev/test |

## Commands

```bash
# Build
pnpm --filter @ai-companion/api build

# Typecheck
pnpm --filter @ai-companion/api typecheck

# Test (Vitest with unplugin-swc)
pnpm --filter @ai-companion/api test

# Dev HTTP API
pnpm --filter @ai-companion/api start:dev

# Dev headless worker
pnpm --filter @ai-companion/api start:worker:dev
```

## Conventions

- Domain services in `src/modules/*` depend only on `Symbol.for(...)` tokens and port interfaces from `src/infrastructure/ports/`, never on vendor SDK classes directly.
- Runs as native Node.js 22 ESM (`"type": "module"` with `NodeNext`). Use `.js` extensions on relative imports and use value imports (not `import type`) for NestJS injected classes so decorator metadata survives compilation.
- Validate all inputs, outputs, and structured model outputs with Zod schemas from `@ai-companion/shared`.
- Better Auth handles authentication on `/api/auth/*` (replacing `@nestjs/authentication`); `nestjs-pino` redacted JSON logs and Sentry handle telemetry (replacing `@nestjs/observe`); a custom `DRIZZLE_DB` `pg` Pool provider connects Neon and local Docker Postgres identically.
- Add concise `why` comments explaining non obvious module boundaries, security invariants, and parser or concurrency limits.

## Gotchas

- Vitest must keep `unplugin-swc` enabled in `vitest.config.ts` so TypeScript decorator metadata (`design:paramtypes`) is preserved for NestJS dependency injection.
- Build `@ai-companion/shared` before running `apps/api` commands when shared contracts change, because Node ESM resolves `@ai-companion/shared` from its compiled `dist/` directory.
- In Drizzle single table queries, explicitly table qualify outer column references inside correlated `sql` subqueries (for example `"documents"."id"`), because Drizzle emits unqualified column names that bind to the inner table.

## Agent skills

- [nestjs](../../.agents/skills/nestjs/): `nestjs/agent-skills`, NestJS 12 ESM project structure and module conventions
- [nestjs-feature](../../.agents/skills/nestjs-feature/): `nestjs/agent-skills`, HTTP controllers, Zod validation pipes, error bodies, and SSE
- [nestjs-data](../../.agents/skills/nestjs-data/): `nestjs/agent-skills`, repository and transaction boundaries (paired with custom `DRIZZLE_DB` Pool)
- [nestjs-auth](../../.agents/skills/nestjs-auth/): `nestjs/agent-skills`, guard ordering reference only (do not install `@nestjs/authentication`; use Better Auth)
- [nestjs-production](../../.agents/skills/nestjs-production/): `nestjs/agent-skills`, `@nestjs/config`, `@nestjs/terminus`, throttling, and graceful shutdown
- [nestjs-testing](../../.agents/skills/nestjs-testing/): `nestjs/agent-skills`, `@nestjs/testing` and Vitest patterns
- [nestjs-best-practices](../../.agents/skills/nestjs-best-practices/): `kadajett/agent-nestjs-skills`, NestJS architecture, dependency injection, and security review
- [neon-drizzle](../../.agents/skills/neon-drizzle/): `neondatabase/ai-rules`, Drizzle ORM schemas, `pgvector` indexes, and Neon migrations
- [better-auth-best-practices](../../.agents/skills/better-auth-best-practices/): `better-auth/skills`, Better Auth server and Drizzle adapter setup
- [better-auth-security-best-practices](../../.agents/skills/better-auth-security-best-practices/): `better-auth/skills`, CSRF, trusted origins, rate limiting, and session hardening
- [vitest](../../.agents/skills/vitest/): `antfu/skills`, unit and integration test suites

## Related specs

- [Spec 0001: Stack and architecture](../../docs/specs/0001-stack-and-architecture/index.md)
- [Spec 0004: Account sign in and private spaces](../../docs/specs/0004-account-sign-in-private-spaces/index.md)
- [Spec 0005: Thin note upload and indexing](../../docs/specs/0005-thin-note-upload-indexing/index.md)
- [Spec 0006: Grounded streaming chat and citations](../../docs/specs/0006-grounded-streaming-chat-citations/index.md)
- [Spec 0007: Book ingestion for PDF and EPUB](../../docs/specs/0007-book-ingestion-pdf-epub/index.md)
- [Spec 0008: Conversation history and saved bookmarks (Assumed)](../../docs/specs/0008-conversation-history-saved-bookmarks/index.md)
- [Spec 0009: Bilingual semantic search](../../docs/specs/0009-bilingual-semantic-search/index.md)

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
