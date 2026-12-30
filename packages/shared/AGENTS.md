# packages/shared

## Overview

This workspace (`@ai-companion/shared`) holds pure TypeScript domain types, Zod validation schemas, API error codes, SSE event envelopes, and explicit ingestion state constants shared across `apps/api` and `apps/mobile`.

## Key files

| File | Owns |
|---|---|
| `src/index.ts` | Public package barrel exporting all shared domain types and schemas |
| `src/domain.ts` | Explicit ingestion states, error codes, language and direction types, and core domain enums |
| `src/contracts.ts` | Zod request, response, health, and streaming event schemas |
| `src/id.ts` | Monotonic RFC 9562 UUIDv7 entity identifier generator |
| `src/text.ts` | Arabic search text normalizer, language detection, deterministic MIME types, and code point safe trimming |

## Commands

```bash
# Build dist/ JS and .d.ts declarations
pnpm --filter @ai-companion/shared build

# Typecheck
pnpm --filter @ai-companion/shared typecheck

# Test
pnpm --filter @ai-companion/shared test
```

## Conventions

- Keep this package runtime agnostic: no Node only APIs, no React Native imports, and no vendor SDKs.
- Export every contract with a Zod schema first and derive TypeScript types with `z.infer` so backend validation and mobile clients stay in sync.
- Run `pnpm --filter @ai-companion/shared build` after edits so `dist/` stays current for `apps/api` (Node ESM) and `apps/mobile`.

## Agent skills

- [vitest](../../.agents/skills/vitest/): `antfu/skills`, fast contract and schema unit tests

## Related specs

- [Spec 0001: Stack and architecture](../../docs/specs/0001-stack-and-architecture/index.md)

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
