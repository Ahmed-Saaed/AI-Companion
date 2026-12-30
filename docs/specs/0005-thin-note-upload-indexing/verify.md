# Verify: thin note upload and indexing · spec 0005 · updated 2026-12-30
_Steps derived from spec 0005 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Open a space from the Spaces Library in English LTR -> confirm `/(app)/spaces/[spaceId]` opens with empty state and Add note button, and confirm archived spaces hide the Add note button and show the read only notice → AC-8
- [ ] Tap Add note -> Quick note -> enter an Arabic title and Arabic Markdown body with `#` headings -> confirm live UTF 8 byte counter updates, draft restores after closing and reopening the sheet, and saving closes the sheet and shows the note moving from `queued` to `indexed` via 2 second polling → AC-4, AC-8
- [ ] Switch app language to Arabic RTL -> open the indexed note -> confirm `AppHeader`, status stepper timestamps (`createdAt`, `latestJob.startedAt`, `indexedAt`), metadata, and collapsible Chunk Preview render cleanly in RTL with Western numerals and exact Markdown `sectionPath` → AC-6, AC-8
- [ ] Tap Add note -> Upload file -> select a `.md` or `.txt` file -> confirm streaming SHA256 digest, live upload progress bar, cancel button (which removes the pending `uploaded` row), and successful `indexed` completion → AC-2, AC-3, AC-8
- [ ] Upload or save a duplicate note with identical content in the same space -> confirm localized duplicate confirmation dialog shows the existing filename and status, and tapping Add anyway succeeds with `allowDuplicate: true` → AC-2, AC-3, AC-4, AC-8
- [ ] Sign out or trigger an unexpected `401` while an unsent Quick Note draft exists -> confirm all `draft:quick-note:*` keys are wiped while `ui.language` stays intact → AC-8
- [ ] Open a failed note with a retryable error code -> confirm Retry indexing button appears (and stays hidden for terminal failures or archived spaces) and tapping Remove note hides the note immediately → AC-7, AC-8

## Commands
- [ ] `pnpm build && pnpm typecheck && pnpm lint && pnpm format:check` -> all workspaces build, typecheck, lint, and pass Prettier checks cleanly → AC-1
- [ ] `pnpm test` -> `10/10` shared, `58/58` API unit (including chunk offsets, code fences, Arabic normalization, PE vs `"MZ"` validation, and `AI_PROVIDER_MODE` production rejection), and `28/28` mobile unit (including `(userId, spaceId)` draft scoping and wipe) pass → AC-1, AC-6, AC-9
- [ ] `TEST_DATABASE_URL=<neon_url> pnpm --filter @ai-companion/api exec vitest run src/modules/ingestion/ingestion.integration.spec.ts` -> `5/5` live PostgreSQL 17 integration tests pass: Arabic quick note end to end indexing + `document_chunk_embeddings` + per batch `usage_ledger` + idempotent re run, `409 DUPLICATE_DOCUMENT` with `details.existingDocument`, PDF renamed to `.txt` rejected with `422 UPLOAD_INVALID` (`details.failureCode = INVALID_FILE_SIGNATURE`) leaving `storage_bytes_used = 0`, User B receives `404` on every User A document endpoint, and deletion decrements `storage_bytes_used` only when `EXISTS(ingestion_jobs)` was true → AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-9

## Acceptance-criteria coverage
- AC-1 covered by build/typecheck/unit test commands · AC-2 covered by file upload manual step and integration test · AC-3 covered by finalize validation and duplicate integration tests · AC-4 covered by Arabic quick note manual step and integration test · AC-5 covered by worker outbox/ingestion integration test · AC-6 covered by chunker/Arabic unit tests and RTL chunk preview check · AC-7 covered by retry/delete manual step and horizontal isolation + storage accounting integration tests · AC-8 covered by all mobile UI/manual steps · AC-9 covered by unit + live PostgreSQL integration tests and `docs/learning/06-thin-ingestion-question-bank.md`
