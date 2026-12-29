# ADR 0001: Foundational Stack, Monorepo Topology, and Dual Mode Vendor Ports

- **Status**: In Progress (governed by [Spec 0001](../specs/0001-stack-and-architecture/index.md))
- **Date**: 2026-12-26 (scaffolded 2026-12-29)

## Canonical record

To prevent drift between `docs/adr/` and the `/architect` spec workflow in `docs/specs/`, the authoritative Phase 0 architecture decision record and rationale live in:

- Build and stack specification: [docs/specs/0001-stack-and-architecture/index.md](../specs/0001-stack-and-architecture/index.md)
- Context, full stack options considered, cost model, skills inventory, and references: [docs/specs/0001-stack-and-architecture/rationale.md](../specs/0001-stack-and-architecture/rationale.md)

## Summary of Phase 0 decisions settled

1. **Repository**: Single `pnpm` monorepo (`node-linker=hoisted` for Windows Android Gradle and Expo Metro) containing `apps/mobile`, `apps/api`, and compiled `packages/shared` (Zod `4.6+`).
2. **Mobile**: Expo SDK `58+` Development Builds (Android first, iOS compatible packages), Expo Router (`src/app` routes only), Redux Toolkit + RTK Query, `expo-sqlite`, `StyleSheet` semantic tokens, `i18next` + `expo-localization` for English and Arabic RTL, and `expo/fetch` `ReadableStream` SSE with sequence cursor replay.
3. **Backend & Workers**: NestJS `12` ESM modular monolith on Fastify (`main.ts` HTTP/SSE + headless `worker.ts` BullMQ/outbox worker) deployed on Railway EU West with fixed price Railway TCP Redis (`ioredis`).
4. **Data, Hybrid Search, & Storage**: Neon PostgreSQL `17` (EU Central Frankfurt) + Drizzle ORM + `pgvector >= 0.8.0` partial HNSW indexes (`hnsw.iterative_scan = relaxed_order`) + Arabic normalized Postgres full text search (`arabic` and `simple`) fused via Reciprocal Rank Fusion; Cloudflare R2 (`eu` jurisdiction) + local Docker Compose (`pgvector:pg17`, `redis:7-alpine`, `minio`).
5. **Auth**: Self hosted Better Auth in `apps/api` (`/api/auth/*` raw body Fastify scope, Drizzle adapter, `storeSessionInDatabase: true`) + `@better-auth/expo` compact token in `expo-secure-store`.
6. **Parsers**: Isolated Node `worker_threads` (`2` max concurrent, `256 MB` V8 heap cap, temp disk files) using `unpdf` for PDFs and streaming `yauzl` + `fast-xml-parser` (`processEntities: false`) for EPUBs (`50 MB` / `800` page cap, scanned PDFs gracefully rejected in MVP).
7. **AI & Dual Quota Model**: `10` `Symbol` injected vendor ports supporting Paid Managed OpenAI (`gpt-4.1-mini` + `text-embedding-3-small` at `1536` dims, `< $0.75` wholesale starter cap, `1 GB` R2 storage, Google Play server verified top up bundles) alongside a `$0.00` cost to us Free BYOK tier (`50 MB` R2 cap, user Google Gemini AI Studio `gemini-2.5-flash` + L2 normalized `gemini-embedding-001` at `1536` dims or user OpenAI key, encrypted in Postgres via versioned `AES-256-GCM` envelope encryption with `userId:keyId:provider` AAD).
