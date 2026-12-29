# Verify: Stack and architecture · spec 0001 · updated 2026-12-29
_Steps derived from Feature 1 Done when in `docs/scope/scope.md` and `docs/specs/0001-stack-and-architecture/index.md`. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Open `apps/mobile` (`pnpm run dev:mobile`) and tap the language preview toggle on `FoundationShellScreen` -> text alignment, reading direction, and row layout switch cleanly between English (`LTR`) and Arabic (`RTL`), and shared contract values (`1536` dimensions, `9` ingestion states, `50 MB` / `800` pages) render without error -> Done when: mobile scaffold boots and builds locally
- [x] Open [docs/learning/01-stack-question-bank.md](../../learning/01-stack-question-bank.md) in a Markdown preview -> all `10` self quiz items expand and collapse cleanly via `<details>` blocks -> Done when: learning question bank written with collapsible self quiz answers
- [x] Inspect module header `WHY` notes in `packages/shared/src/domain.ts`, `apps/api/src/infrastructure/ports/*.ts`, and `apps/mobile/src/core/*` -> each explains why that boundary exists and what must never cross it -> Done when: `why` notes explain module boundaries in code

## Commands
- [x] `pnpm run build` -> exits `0`, emitting `packages/shared/dist/index.{js,d.ts}` and `apps/api/dist/{main,worker}.js` -> Done when: empty backend and shared scaffolds build locally
- [x] `pnpm run typecheck` -> exits `0` across `@ai-companion/shared`, `@ai-companion/api`, and `@ai-companion/mobile` under strict TypeScript -> Done when: strict typing compiles cleanly across monorepo
- [x] `pnpm run test` -> exits `0`, passing shared Zod contract tests and NestJS `12` Fastify integration tests (`GET /health`, `GET /ready` across all `10` `Symbol` ports, `404` `ApiErrorEnvelope`, `AES-256-GCM` AAD keyring tamper rejection, `1536` L2 normalization, and Arabic search normalization) -> Done when: provider port contracts and DI boundaries verified
- [x] `node apps/api/dist/worker.js --smoke-check` -> exits `0` after booting and closing the headless worker Nest context -> Done when: background worker entrypoint boots cleanly
- [x] Start `node apps/api/dist/main.js` on a free local `PORT`, request `GET /health` and `GET /ready`, then stop by PID -> both return `200` matching `@ai-companion/shared` Zod schemas with all `10` ports reporting `stub` -> Done when: API boots and serves health/readiness probes offline
- [x] Run `npx expo export --platform android --output-dir .expo-verify-bundle` in `apps/mobile` (then remove `.expo-verify-bundle`) -> exits `0` and produces the Android Hermes bundle -> Done when: Expo mobile scaffold builds locally

## Acceptance-criteria coverage
- Spec `0001` recorded and `docs/SKILLS_MAP.md` mapped from verified environment skills · covered by `docs/specs/0001-stack-and-architecture/index.md` and `docs/SKILLS_MAP.md`
- Mobile, shared, API, and worker scaffolds boot and build locally · covered by Commands 1 through 6 and UI step 1
- `why` notes explain module boundaries in code · covered by UI step 3
- `docs/learning/01-stack-question-bank.md` written with collapsible self quiz answers · covered by UI step 2
