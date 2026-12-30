This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo SDK, Expo Services, or React Native API:

1. Run `npx @expo/agent-cli docs:search <query>`.
2. If the CLI can't find docs for this SDK, use the major version of `expo` in `package.json` to fetch `https://docs.expo.dev/versions/v<major>.0.0/`.
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Expo Services

- Use Expo Build (`eas build`, formerly EAS Build) to build and sign the app in the cloud without local Xcode or Android Studio.
- Use Expo Submit (`eas submit`, formerly EAS Submit) to submit builds to the app stores.
- Use Expo Update (`eas update`, formerly EAS Update) to ship over-the-air updates.

Run EAS CLI as `bunx eas-cli <command>` in Bun projects or `npx eas-cli@latest <command>` otherwise. Use that form wherever the docs show `eas <command>`.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library, run `npx @expo/agent-cli status` to learn whether the app is compatible with Expo Go or needs a development build.
- Install packages with `npx @expo/agent-cli install <package>`, never with npm, yarn, pnpm, or bun add. It resolves SDK-compatible versions.
- Before you declare a task done, run `npx @expo/agent-cli typecheck` and `npx @expo/agent-cli lint`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies.

## AI Companion mobile conventions

- Organize code by domain: `src/app/` (Expo Router routes only), `src/core/` (Redux store, RTK Query base API, SSE client, SQLite, auth, theme, i18n), `src/features/` (product domains), and `src/shared/` (reusable primitives and RTL helpers).
- Use Redux Toolkit for client state and RTK Query for server state; keep unsent drafts and metadata caches safe across app backgrounding.
- Store Better Auth session cookies only in `expo-secure-store` via `@better-auth/expo`, attach `Cookie` with `credentials: 'omit'` in RTK Query, keep server cache strictly in memory, and wipe `expo-secure-store` + RTK Query cache + `activeSpaceId` + local `expo-sqlite` drafts and recent searches on sign out, `401`, or `403 ACCOUNT_DELETING`.
- Keep pure mobile helper state (such as `src/core/notifications/book-notifications-state.ts` and `src/features/documents/book-upload-helpers.ts`) free of `react-native` and native Expo imports so Node Vitest unit tests run cleanly without Flow parsing.
- Request Expo push permission contextually right after the first PDF or EPUB upload starts (never on cold launch), unregister the stored push token best effort before voluntary Sign Out, and silently reclaim it on sign in when OS permission is already granted.
- Build every screen bilingual (English LTR and Arabic RTL) using semantic tokens and logical layout properties rather than hardcoded left or right spacing.
- Add concise `why` comments explaining non obvious layout, streaming, or offline cache choices.

## Agent skills

- [maestro-mobile-testing](../../.agents/skills/maestro-mobile-testing/): `tovimx/maestro-mobile-testing-skill`, Android and iOS E2E YAML test flows
- [vitest](../../.agents/skills/vitest/): `antfu/skills`, fast unit tests for Redux slices and pure helpers

## Related specs

- [Spec 0001: Stack and architecture](../../docs/specs/0001-stack-and-architecture/index.md)
- [Spec 0004: Account sign in and private spaces](../../docs/specs/0004-account-sign-in-private-spaces/index.md)
- [Spec 0005: Thin note upload and indexing](../../docs/specs/0005-thin-note-upload-indexing/index.md)
- [Spec 0006: Grounded streaming chat and citations](../../docs/specs/0006-grounded-streaming-chat-citations/index.md)
- [Spec 0007: Book ingestion for PDF and EPUB](../../docs/specs/0007-book-ingestion-pdf-epub/index.md)
- [Spec 0008: Conversation history and saved bookmarks (Assumed)](../../docs/specs/0008-conversation-history-saved-bookmarks/index.md)
- [Spec 0009: Bilingual semantic search](../../docs/specs/0009-bilingual-semantic-search/index.md)

<!-- BEGIN EXPO AGENT CLI MANAGED BLOCK -->
<!-- Generated by `npx @expo/agent-cli agents:setup`. Everything inside the markers is overwritten on the next run. -->

## Commands

For the operations listed below, use `@expo/agent-cli` in place of the equivalent commands elsewhere in this file or in loaded skills. Use `bunx` instead of `npx` when `bun.lock` is present.

- `npx @expo/agent-cli status` — the SDK version, the native directories, whether Expo Go can run the app, and suggested next steps
- `npx @expo/agent-cli install <pkg>` — install a package at the version this SDK wants, and report what it changes natively. `install --fix` repairs incompatible versions.
- `npx @expo/agent-cli dev --ios` (or `--android` or `--web`) — get the app onto a device: it prints the plan, then runs it, and builds only when the project needs a build. Add `--plan` to print the steps without running them.
- If Metro is running when you add a platform-specific file (such as `*.web.ts`) or add, edit, or remove Metro config, run `npx @expo/agent-cli dev:stop` and repeat the original dev or start command before checking the app.
- `npx @expo/agent-cli smoke --ios` (or `--android`) — the gate before you are done: the dev server bundles, the app is up, and nothing threw. It also saves a screenshot of the app and prints its path; open it to check what the screen shows.

For everything else, run `npx @expo/agent-cli help workflow`: the other commands in order, the exit codes, and the `--json` contract. `npx @expo/agent-cli help <command>` gives the options and examples of one command.

## Expo docs

- `npx @expo/agent-cli docs:search <query>` detects the project’s SDK, downloads missing docs, and returns ranked matches with local file paths and line numbers.
- `npx @expo/agent-cli docs:sync` downloads or refreshes the docs without a search.

Both commands print the docs root and the selected SDK’s API reference directory. Skip other SDKs under `versions/`. Prefer local files over web requests. For `https://docs.expo.dev/<path>.md`, open `<path>.md` under the docs root.

## Devices

Each worktree gets its own device: `dev` and `smoke` create or reuse a simulator or emulator bound to this worktree, and `navigate` and the `runtime:*` commands use that device. Agents in parallel worktrees do not share one.
Run `npx @expo/agent-cli dev --ios` (or `--android`) before `navigate`, `runtime:reload` or `runtime:stop`, or they refuse with `NO_BOUND_DEVICE` and name the command. Never boot, shut down or delete a simulator named `agent-cli …` yourself, and never kill an emulator instance started with `-read-only`; it may be bound to another worktree.

## Expo skills

For work on Expo apps or Expo Services, start with the `expo-overview` skill. If unavailable, ask the user whether to run `npx @expo/agent-cli agents:setup` to install Expo skills for their user account. Then read any relevant package skills listed below.

<!-- BEGIN EXPO PACKAGE SKILLS -->

## Package skills

Before using or modifying a package listed below, read its relevant skill for package-specific guidance.

| Package | Skill | Read |
| --- | --- | --- |
| expo-sqlite | expo-sqlite | [node_modules/expo-sqlite/skills/expo-sqlite/SKILL.md](node_modules/expo-sqlite/skills/expo-sqlite/SKILL.md) |

Run `npx @expo/agent-cli skills:sync` after changing dependencies to refresh this index. Run `npx @expo/agent-cli skills:list` to see available package skills.

<!-- END EXPO PACKAGE SKILLS -->

Commands end with a `Suggested next:` section — suggested follow-up commands, not required steps. Run one only when it serves your current goal.

## Feedback

If an Expo tool, skill, or doc leaves you guessing, forces a workaround, or gives incorrect guidance, offer to send feedback with `npx @expo/agent-cli feedback`.

Never include secrets or personal data. Show the user the message and get their consent before sending. If they decline, do not ask again this session.

<!-- END EXPO AGENT CLI MANAGED BLOCK -->
