# Verify: conversation history and saved bookmarks · spec 0008 · updated 2026-12-30
_Steps derived from spec 0008 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Open a space chat with multiple threads → tap the History icon in the header → verify threads paginate (`Load older conversations`), rename a thread, and delete a thread without loading full message histories into memory → AC-2, AC-4
- [ ] Type an unsent draft in thread A, switch to thread B, background/reopen the app, and return to thread A → verify each thread restores its own draft and Sign Out clears every draft → AC-4
- [ ] In a long thread with more than 30 messages → tap `Load older messages` at the top of the transcript → verify older messages prepend cleanly without duplicates → AC-4
- [ ] Tap `Save answer` on a cited assistant reply, `Save passage` inside `CitationInspectorSheet`, and `Save bookmark` on a chunk card in `NoteDetailScreen` → open Saved Bookmarks from `SpacesLibraryScreen` → verify space filter chips, citation inspector links, `Open thread`/`Open source`, edit note, and delete work in both English LTR and Arabic RTL → AC-3, AC-5
- [ ] Delete a conversation or document that has a saved bookmark → refresh `SavedLibraryScreen` → verify the bookmark excerpt and personal note survive with the `Original source removed` badge instead of a broken link → AC-2, AC-3, AC-5

## Commands
- [x] `pnpm build && pnpm typecheck` → compiles `@ai-companion/shared`, `@ai-companion/api`, and `@ai-companion/mobile` with zero errors → AC-1, AC-6
- [x] `pnpm test` → passes all shared (`14`), API unit (`86`), live Neon PostgreSQL 17 integration (`3`), and mobile (`42`) tests including saved bookmark ownership checks, `ON DELETE SET NULL` survival, per conversation draft LRU eviction, and English/Arabic key parity → AC-1, AC-2, AC-3, AC-4, AC-5
- [x] `pnpm lint && pnpm format:check` → zero ESLint or Prettier issues → AC-6

## Acceptance-criteria coverage
- AC-1 covered by `pnpm build`, `pnpm typecheck`, `packages/shared/src/contracts.spec.ts`
- AC-2 covered by `PATCH`/`DELETE` conversation routes and UI history/deletion checks
- AC-3 covered by `apps/api/src/modules/saved/saved.service.spec.ts` and `SavedLibraryScreen` manual checks
- AC-4 covered by `apps/mobile/src/features/saved/history-and-saved.test.ts` and mobile history/draft manual checks
- AC-5 covered by `SavedLibraryScreen`, `CitationInspectorSheet`, `NoteDetailScreen`, and bilingual `saved.json` parity test
- AC-6 covered by `why` comments in `chat-draft.ts`, `saved.api.ts`, `saved.service.ts`, `chat.service.ts` and `docs/learning/09-history-saved-question-bank.md`
