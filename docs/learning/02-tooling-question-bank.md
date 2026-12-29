# 02. Coding Standards and Tooling Question Bank

Test your understanding of our monorepo context files (`AGENTS.md`), linting, formatting, pre commit hooks, and CI setup before moving to the Data model foundation. Try answering each question in your own words first, then open the answer to compare.

---

### 1. Why does AI Companion keep durable rules in `AGENTS.md` (root plus per workspace) and make `CLAUDE.md` a one line `@AGENTS.md` pointer?

<details>
<summary>Show answer</summary>

Different AI coding tools read different filenames, and duplicating instructions across two files guarantees they will drift apart. Making `AGENTS.md` the single canonical source of truth (root for monorepo wide standards, plus `apps/api/AGENTS.md`, `apps/mobile/AGENTS.md`, and `packages/shared/AGENTS.md` for workspace specific commands and gotchas) and keeping `CLAUDE.md` as a thin `@AGENTS.md` import ensures every tool reads the exact same conventions without bloat or stale copies.

</details>

---

### 2. Why did we disable `@typescript-eslint/consistent-type-imports` inside `apps/api` in `eslint.config.mjs`?

<details>
<summary>Show answer</summary>

NestJS constructor dependency injection relies on TypeScript emitting runtime metadata (`design:paramtypes`) for injected classes. When an injected class is imported with `import type`, TypeScript erases the import completely during compilation, so NestJS receives `undefined` at runtime and fails to resolve the provider. Keeping `consistent-type-imports` off for `apps/api` prevents auto fixers from breaking NestJS DI.

</details>

---

### 3. Why did ESLint flag the original Arabic diacritic regex `/[\u0640\u064B-\u065F\u0670]/g` with `no-misleading-character-class`, and how did we fix it safely?

<details>
<summary>Show answer</summary>

In Unicode, `\u0640` (Arabic tatweel) is a base character and `\u064B` (fathatan) is a combining mark. Placing them adjacent inside `[...]` looks to readers and Unicode engines like a single combined grapheme rather than two independent code points to match. Splitting tatweel into an alternation `/(?:\u0640|[\u064B-\u065F\u0670])/g` preserves identical normalization behavior while making the intent unambiguous and passing ESLint cleanly.

</details>

---

### 4. Why does `eslint-config-prettier` have to be placed at the very end of `eslint.config.mjs`?

<details>
<summary>Show answer</summary>

ESLint flat configs apply entries in array order, where later entries override earlier ones. Placing `eslint-config-prettier` last turns off every stylistic ESLint rule that could conflict with Prettier (such as indentation, quotes, or line breaks). That way ESLint owns code correctness and safety rules (like banning `any`), while Prettier owns formatting exclusively.

</details>

---

### 5. Why do we run `lint-staged` inside `.husky/pre-commit` instead of running `pnpm lint` and `pnpm test` across the whole monorepo on every commit?

<details>
<summary>Show answer</summary>

Pre commit hooks run on every local commit. Running full repo builds and tests on every commit slows down small iterations and tempts developers to bypass hooks with `--no-verify`. `lint-staged` runs `eslint --fix` and `prettier --write` only on the files currently staged for commit, giving fast feedback in seconds, while `.github/workflows/ci.yml` runs the full format check, lint, typecheck, build, and test gate on every push and pull request.

</details>

---

### 6. Why does `.github/workflows/ci.yml` pass completely offline with zero OpenAI, Gemini, Neon, or Cloudflare R2 secrets?

<details>
<summary>Show answer</summary>

Because every external vendor in `apps/api` sits behind a `Symbol.for(...)` port interface with a deterministic offline binding in `InfrastructureStubsModule`. CI can therefore run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` on every pull request without exposing cloud credentials or incurring external API charges.

</details>
