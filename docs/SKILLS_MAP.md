# Verified Agent Skills Map for AI Companion

This file maps the real skills verified in your environment to concrete work across AI Companion. Every entry comes from inspecting its actual `SKILL.md` file rather than guessing names or features.

## 1. The Nine Core Workflow Skills

These nine workflow skills live in `.gemini/config/skills/` (mirrored in global `.agents/skills/`) and govern how features move from product scope through architecture, scaffolding, verification, testing, and durable context sync.

| Skill | Verified purpose | When to invoke | AI Companion phases that benefit | Where use is unnecessary or counterproductive |
|---|---|---|---|---|
| `scope` | Maintains the coarse living plan in `docs/scope/scope.md` (plan, replan, or enroll one feature) without picking tools or dumping atomic tasks. | Run bare `/scope` after shipping a slice to reconcile progress, or `/scope <feature>` to enroll a new capability. | Phase 0 planning and boundary checks after Slices 1 through 5. | Never use to design technical internals, pick libraries, or list file level tasks (that belongs in `/architect`). |
| `architect` | Runs structured technical discovery across `ARCHITECTURE`, `FEATURE`, `ENHANCEMENT`, and `CROSS-CUTTING` modes, recommends options, runs optional model cross checks, and owns all specs in `docs/specs/`. | Run before any feature tagged `needs a decision` or whenever a required value has no named source. | Foundations (`0001` Stack, Data model, Design system) and every `needs a decision` feature across Slices 1 through 5. | Counterproductive for tiny bug fixes, copy edits, or features like Feature 9 (`Conversation history and saved bookmarks`) whose architecture is already settled by earlier specs. |
| `audit` | Bootstraps and gap fills `AGENTS.md` context files (root and nested area files) plus thin `CLAUDE.md` pointers without overwriting curated rules. | Run once right after the Feature 1 scaffold lands (Feature 2: `Coding standards and tooling`) or when adding a major undocumented workspace folder. | Feature 2 (`Coding standards and tooling`) right after Feature 1 scaffolding completes. | Do not run before the stack scaffold exists, and do not use for routine post feature updates (`/sync` handles incremental maintenance). |
| `develop` | Turns an approved spec and `AGENTS.md` rules into working UI and backend code, enforcing the Step 0 spec gate so load bearing choices are never invented mid build. | Run to execute the `Scaffold from the decision` or `Build it` box on an active scope feature. | Feature 1 monorepo scaffold, Feature 2 tooling install, and every build slice from Foundation through Slice 5. | Never run on an undecided `needs a decision` feature unless deliberately recording temporary decision debt as an `Assumed` spec. |
| `check` | Pre merge quality gate with two modes: `/check verify` (drives the running app against every spec acceptance criterion) and `/check review` (runs a senior diff review on a fresh model, writing to `docs/reviews/`). | Run `/check verify <feature>` right after `/develop` on every `Beta` and `GA` feature; add `/check review <feature>` on `GA` features before merge. | Every `Beta` feature (`verify`) and high risk `GA` features: Feature 5 (Auth and spaces), Feature 13 (Quotas and billing), and Feature 14 (Deletion and export). | Do not expect `/check` to fix bugs or edit files (it is strictly read only on source code), and skip on throwaway spikes. |
| `test` | Targets uncommitted git changes, classifies each touched file (logic, component, API route, flow), and writes focused unit, integration, or E2E suites tracing to spec acceptance criteria. | Run `/test <feature>` after `/check verify` passes on a feature or after `/debug` lands a root cause fix. | Feature 2 tooling check and every `Beta` and `GA` feature across Foundations and Slices 1 through 5. | Unnecessary on documentation only commits, and counterproductive if used to lock in temporary stub scaffolding that a later slice replaces. |
| `debug` | Runs a strict scientific loop (`reproduce -> localize -> hypothesize -> test -> fix -> verify`) to find and patch a bug's root cause with minimal code change. | Invoke when a test fails for an unclear reason, `/check verify` uncovers broken runtime behavior, or mobile SSE/ingestion misbehaves. | Any slice encountering non obvious failures (such as Fastify stream aborts, Android presigned upload networking, or `worker_threads` parser crashes). | Counterproductive for adding missing features, redesigning flawed specs (route to `/architect`), or doing broad code cleanup. |
| `document` | Drafts factual human facing prose (`pr`, `changelog`, `release-note`, or `postmortem`) strictly from real git commits, diffs, and incident facts. | Run `/document pr` when opening pull requests, `/document release-note` for store builds, and `/document` on `GA` features. | `GA` features (Features 5, 13, 14) and Android release packaging. | Never use to write build specs, `AGENTS.md` context rules, or code comments. |
| `sync` | Closes the loop around merge by updating single lines in root/nested `AGENTS.md`, reconciling scope checkboxes from repo evidence, advancing spec status lines, and flagging stale specs. | Run as the closing step when a feature or slice is complete and ready to merge. | End of every completed Foundation feature and Tracer Bullet slice. | Cannot create or restructure root `AGENTS.md` (use `/audit`) and cannot rewrite spec decisions (use `/architect`). |

## 2. Verified Session and Quality Helper Skills (Global `.agents/skills/`)

These five additional workflow utilities are installed in your global `.agents/skills/` folder:

1. `imprint`: Extracts visual spacing, color, typography, and radius patterns from newly built UI components into `ui-registry.md` so later screens stay visually consistent. Useful starting in Feature 4 (`Design system and bilingual UI foundation`) and mobile UI slices; unnecessary on backend tasks.
2. `recover`: Diagnoses stalled or polluted AI coding sessions into targeted fix, hard git reset, or full architectural rethink before more prompts make code worse. Useful only when a build attempt loops more than twice; skip during normal green builds.
3. `remember`: Saves and restores session handoff notes (`memory.md`) with strict secret redaction rules. Useful across multi day breaks; redundant when `PROGRESS.md`, `scope.md`, and `docs/specs/` already hold complete state.
4. `review`: Standalone three layer plan/architecture/production readiness checker. On this project, prefer `/check review` (from the core `check` skill) for `GA` features because `/check` integrates directly with `docs/specs/`, fresh model selection, and `docs/reviews/`.
5. `find-skills`: Discovers and installs community Agent Skills via `npx skills`. Used only when adopting a brand new tool not already covered in `.agents/skills/`.

## 3. Workspace Stack Skills Installed in `.agents/skills/`

Installed specifically for Spec `0001` (`docs/specs/0001-stack-and-architecture/index.md`):

| Skill | Target workspace | How AI Companion uses it (and project specific guardrails) |
|---|---|---|
| `nestjs`, `nestjs-feature`, `nestjs-production`, `nestjs-testing`, `nestjs-best-practices` | `apps/api` | Governs NestJS `12` ESM module layout, `StandardSchemaValidationPipe` with Zod `4.6`, `@nestjs/terminus` `/health` and `/ready` probes, graceful shutdown, and Vitest testing. **Guardrail**: Spec `0001` uses redacted JSON logging + Sentry rather than `@nestjs/observe`. |
| `nestjs-data` | `apps/api/src/infrastructure/database` | Reference for NestJS repository and transaction boundaries. **Guardrail**: Spec `0001` uses a custom `DRIZZLE_DB` `pg` Pool provider (per `neon-drizzle`) for identical Neon and local Docker Postgres behavior. |
| `nestjs-auth` | `apps/api/src/modules/auth` | Reference only for timing safe auth principles and guard ordering. **Guardrail**: Do **not** install `@nestjs/authentication`; Spec `0001` uses Better Auth (`better-auth-best-practices`) for identity and sessions. |
| `neon-drizzle` | `apps/api/src/infrastructure/database` | Governs Drizzle ORM schemas, `pgvector` HNSW migrations via `drizzle-kit` against `DATABASE_URL_DIRECT`, and pooled `DATABASE_URL` queries on Neon and local Docker. |
| `better-auth-best-practices`, `better-auth-security-best-practices` | `apps/api/src/modules/auth`, `apps/mobile/src/core/auth` | Governs Better Auth setup on `/api/auth/*` with Drizzle (`storeSessionInDatabase: true`), CSRF/trusted origins, rate limits, and `@better-auth/expo` compact token storage in `expo-secure-store`. |
| `vitest` | `packages/shared`, `apps/api` | Governs fast unit, contract, and NestJS (`unplugin-swc`) integration test suites. |
| `maestro-mobile-testing` | `apps/mobile` | Governs Maestro YAML mobile E2E test flows (`upload -> cited answer`, bilingual RTL switching, and deletion verification). |

## 4. Global Platform Plugins and Excluded Environment Skills

- **Active platform plugins**:
  - **Expo (`expo` plugin + MCP)**: `expo-overview` (entry router), `expo-project-structure`, `expo-router`, `expo-design-system`, `expo-native-ui`, `expo-ui`, `expo-animation`, `expo-data-fetching`, `expo-dev-client`, `eas-app-stores`, `eas-workflows`. Governs all work in `apps/mobile`.
  - **Neon (`neon`, `neon-postgres` + MCP)**: Governs Neon branch workflows, pooled vs direct URLs, and `pgvector` tuning.
  - **Cloudflare (`cloudflare` + MCP)**: Governs Cloudflare R2 private bucket setup (`eu` jurisdiction) and presigned upload policies.
  - **Sentry (`sentry-get-started`, `sentry-instrument`, `sentry-fix-stack-traces`, `sentry-setup-releases`)**: Governs PII redacted error and latency telemetry across `apps/mobile` and `apps/api`.
- **Installed globally in your machine but excluded from AI Companion (do not invoke)**:
  - `insforge`, `insforge-cli`, `insforge-debug`, `insforge-integrations` (external BaaS not used here).
  - `neon-auth`, `neon-object-storage`, `neon-functions`, `neon-ai-gateway`, `neon-realtime` (we run self hosted Better Auth in `apps/api`, Cloudflare R2, Railway containers, and direct OpenAI/Gemini adapters behind `Symbol` ports).
  - `workers-best-practices`, `workers-development`, `durable-objects`, `nextjs-on-cloudflare` (our backend runs on Node 22 NestJS containers, not Cloudflare Workers).
