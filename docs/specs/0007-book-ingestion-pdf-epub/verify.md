# Verify: book ingestion for PDF and EPUB · spec 0007 · updated 2026-12-30
_Steps derived from spec 0007 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Open a Space Library, tap **Add source**, choose a `.pdf` or `.epub` book under `50 MB` -> expect upload progress bar, active cancel button, sheet dismiss blocked while busy, and contextual OS notification permission prompt right after the first book upload starts → AC-7, AC-8
- [ ] Choose a `.pdf` over `50 MB` or a `.txt` over `5 MB` or an unsupported `.docx` -> expect clear localized validation error in English and Arabic without calling `upload-url` → AC-1, AC-7
- [ ] Watch an uploaded PDF or EPUB process in Space Library and Book Detail -> expect format badge (`PDF` or `EPUB`), extracted `title` and `author`, page and chapter counts, and live progress bar (`latestJobProgressPercent` / `latestJob.progressPercent`) moving `0 -> 15 -> 35 -> 40..95 -> 100` → AC-5, AC-7
- [ ] Open Indexed Passages on an indexed PDF and EPUB -> expect chapter headings, page provenance (`p. 42` or `p. 42 to 43` in English, localized in Arabic), and original filename shown in metadata when different from extracted `title` → AC-5, AC-7
- [ ] Ask a grounded chat question referencing an indexed PDF -> expect citation chips and `CitationInspectorSheet` to display `COALESCE(title, original_filename)` and page or page range (`pageNumber` / `pageEnd`) → AC-5, AC-7
- [ ] Upload a scanned image only PDF (`< 30` non whitespace chars/page), a password protected PDF, or a DRM protected EPUB -> expect localized failure message in English and Arabic, no Retry button, storage quota immediately freed, and later deleting the failed card does not double decrement quota → AC-2, AC-4, AC-5, AC-7
- [ ] Switch UI language between English (`LTR`) and Arabic (`RTL`) -> expect localized book labels, Western digits, isolated mixed script book titles, and Arabic push notification copy when a book completes → AC-6, AC-7
- [ ] Toggle **Book completion alerts** in Account Settings off and on -> expect `GET /v1/me` `bookNotificationsEnabled` to stay in sync; sign out and sign in as a second account -> expect `POST /v1/me/push-tokens/unregister` before sign out and silent token reclaim on sign in when OS permission is already granted → AC-6, AC-8
- [ ] Tap a delivered book completion push notification (both while signed in and from cold launch while signed out) -> expect direct navigation to `/spaces/:spaceId/documents/:documentId` (stashed across `AuthSessionGate` when signed out), and foreground banner suppressed if already viewing that book → AC-8

## Commands
- [x] `pnpm build && pnpm typecheck` → builds `@ai-companion/shared` and `@ai-companion/api` and typechecks all three workspaces cleanly → AC-1
- [x] `pnpm test` → passes `13/13` shared, `80/80` API unit + `3/3` real Neon PostgreSQL 17 integration (`book-ingestion.integration.spec.ts`), and `39/39` mobile tests → AC-1, AC-3, AC-4, AC-5, AC-6, AC-9
- [x] `pnpm lint && pnpm format:check` → zero ESLint errors and zero Prettier mismatches → AC-9
- [x] Query Neon PostgreSQL `information_schema.columns` and `check_constraints` for `documents` (`title`, `author`, `chapter_count`, `storage_accounted`), `ingestion_jobs` (`progress_percent`), and `push_tokens` (`book_notifications_enabled`) → confirms migration `0003_book_ingestion_and_push.sql` is live → AC-2

## Value sourcing checks
- [x] `upload-url` size check: submit `5 MB + 1` as `md` (rejected) vs `10 MB` as `pdf` (accepted) → confirms cap derives from `request.format` + `SYSTEM_LIMITS` → AC-1, AC-3
- [x] `finalize` streaming validation: upload a `pdf` with non `%PDF-` bytes or oversized body → confirms `inspectAndHashObject` aborts early and computes authoritative SHA256 + magic bytes without buffering `50 MB` → AC-3
- [x] Book extraction and chunking: parse an Arabic PDF with Presentation Forms (`U+FB50..U+FEFF`) and a multi chapter EPUB with IDPF font obfuscation → confirms NFKC folding, chapter boundaries never crossed, and `pageNumber`/`pageEnd` accuracy → AC-4, AC-5, AC-9
- [x] Storage accounting: fail a book with `SCANNED_IMAGE_PDF_UNSUPPORTED` (frees storage once via `storage_accounted = false` + `r2_only` purge) then `DELETE` it (no second decrement); contrast with `PARSER_TIMEOUT` (retains R2 and `storage_accounted = true`) → AC-2, AC-5, AC-9
- [x] Push notification copy and pruning: send to an Arabic user with a `> 60` char book title and one `DeviceNotRegistered` token → confirms Arabic copy, `60` char code point truncation with zero passage text, stale token deletion, and deleted doc skip → AC-6, AC-9

## Acceptance-criteria coverage
- AC-1 covered by `pnpm test` (`contracts.spec.ts`) and upload size checks
- AC-2 covered by live Neon schema check and storage accounting checks
- AC-3 covered by streaming `finalize` validation and `book-parser.spec.ts` header precedence tests
- AC-4 covered by `book-parser.spec.ts` (PDF, EPUB, Arabic NFKC, ZIP bomb, DRM, worker timeout)
- AC-5 covered by incremental book chunking, progress bar, citation projection, and `r2_only` purge checks
- AC-6 covered by `PushNotificationProcessor` unit tests, Account Settings toggle, and push token endpoints
- AC-7 covered by Space Library, Add Source sheet, Book Detail, Chunk Preview, and Chat citation UI checks
- AC-8 covered by contextual permission prompt, sign out unregister, sign in reclaim, and deep link checks
- AC-9 covered by full automated test suite and `docs/learning/08-book-ingestion-question-bank.md`
