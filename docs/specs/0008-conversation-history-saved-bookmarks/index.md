# 0008 · Conversation history and saved bookmarks

**Status**: Assumed
**Date**: 2026-12-30
**Authorized by**: Engineer, during /develop

## Owed decision
Saved bookmarks API surface and citation survival semantics, conversation history management (rename, delete, and cursor pagination), per conversation unsent draft persistence and local cache eviction rules, and mobile navigation placement for history and saved items.

## Assumption built on
- **Data model (zero schema migration)**: Reuse the existing `conversations`, `messages`, `message_citations`, and `saved_items` tables from Spec 0002 (`chat.schema.ts`, `memory.schema.ts`). `saved_items` already preserves `excerpt_markdown` and `user_note` with `ON DELETE SET NULL` on `source_message_id`, `source_document_id`, and `source_chunk_id`.
- **Conversation management API**:
  - `PATCH /v1/spaces/:spaceId/conversations/:conversationId` renames a conversation (`title` trimmed `1..80` chars, sets `title_is_auto = false`), rejecting archived spaces (`409 SPACE_ARCHIVED`) and foreign or missing rows (`404 CONVERSATION_NOT_FOUND`).
  - `DELETE /v1/spaces/:spaceId/conversations/:conversationId` cancels any in flight generation in Redis, then deletes the conversation row owned by the caller so `messages` cascade and `saved_items.source_message_id` cleanly becomes `NULL`.
  - Existing cursor paginated `GET /v1/spaces/:spaceId/conversations` and `GET /v1/spaces/:spaceId/conversations/:conversationId/messages` power incremental mobile loading (`20` threads per page, `30` messages per page) without loading full histories into memory.
- **Saved bookmarks API (`SavedModule`)**:
  - `GET /v1/saved-items` (optional `spaceId`, `cursor`, `limit` default `20` max `50`) returns cursor paginated bookmarks ordered by `(created_at DESC, id DESC)` with enriched live source metadata (`spaceName`, `sourceConversationId`, `sourceDocumentTitle`, `sourceSectionPath`, `sourcePageNumber`, `sourcePageEnd`, `sourceAvailable`, and live `citations` for saved assistant messages).
  - `POST /v1/saved-items` saves either an owned assistant message (`sourceMessageId`) or an owned document chunk (`sourceChunkId`) with optional `title` (`1..160` chars) and `userNote` (`0..2000` chars). Cross tenant or missing sources return `404`. Re saving the same `sourceMessageId` or `sourceChunkId` is idempotent and returns the existing bookmark (updating `title`/`userNote` if provided).
  - `PATCH /v1/saved-items/:savedItemId` updates `title` and/or `userNote` for the owner (`404 SAVED_ITEM_NOT_FOUND` otherwise).
  - `DELETE /v1/saved-items/:savedItemId` deletes the bookmark for the owner (`404 SAVED_ITEM_NOT_FOUND` otherwise).
- **Local cache and draft persistence rules**:
  - Unsent chat drafts persist synchronously in `expo-sqlite/kv-store` keyed by `chat:draft:${userId}:${spaceId}:${conversationId ?? 'new'}` (with fallback read of legacy `${userId}:${spaceId}` keys), capped at `50` stored drafts, and wiped on sign out, `401`, and `403 ACCOUNT_DELETING`.
  - Conversation threads, messages, and saved bookmarks stay strictly in RTK Query memory (`Conversation` and `SavedKnowledge` tags) and are never persisted to unencrypted `expo-sqlite/kv-store`, so `performLocalSessionWipe()` clears all private reading history immediately.
- **Mobile UI surfaces (bilingual English LTR and Arabic RTL per `docs/ux/design.md`)**:
  - `ChatScreen` gains a History `BottomSheet` (paginated thread switcher, new chat, rename, delete), a "Load older messages" control at the top of the thread, per conversation draft persistence, and Bookmark actions on completed assistant messages and inside `CitationInspectorSheet`.
  - `NoteDetailScreen` adds a Save bookmark action on each chunk card.
  - `SavedLibraryScreen` (`apps/mobile/src/app/(app)/saved.tsx`), reachable from `SpacesLibraryScreen`'s header, displays space filter chips, paginated saved cards, tappable citations and source links, a calm "Original source removed" badge when `sourceAvailable` is `false`, and an Edit/Remove bookmark sheet.

## Code area
- `packages/shared/src/`
- `apps/api/src/modules/chat/`
- `apps/api/src/modules/saved/`
- `apps/api/src/app.module.ts`
- `apps/mobile/src/app/(app)/saved.tsx`
- `apps/mobile/src/features/chat/`
- `apps/mobile/src/features/documents/note-detail-screen.tsx`
- `apps/mobile/src/features/saved/`
- `apps/mobile/src/features/spaces/spaces-library-screen.tsx`
- `apps/mobile/src/core/i18n/`
- `docs/learning/09-history-saved-question-bank.md`

## Requirements
- **AC-1**: Shared Zod contracts define conversation rename/delete and saved item CRUD/list DTOs, error codes, and limits.
- **AC-2**: Users can rename and delete their own conversations per space; foreign or missing conversations return `404 CONVERSATION_NOT_FOUND` and deleting a conversation preserves any bookmarks created from its messages (`source_message_id` set to `NULL`).
- **AC-3**: Users can create (from an owned assistant message or document chunk), list with cursor pagination and optional `spaceId` filter, edit (`title`/`userNote`), and delete saved bookmarks with strict owner authorization (`404` on cross tenant access) and idempotent duplicate protection.
- **AC-4**: Mobile `ChatScreen` paginates conversation threads and older messages on demand without loading huge histories into memory, supports switching/renaming/deleting threads, and persists unsent drafts per `(userId, spaceId, conversationId)` across app restarts while wiping them on sign out or `401`.
- **AC-5**: Users can bookmark cited answers, citation inspector passages, and document chunks, and inspect, filter, edit, or delete them in `SavedLibraryScreen` with live citation links (or a clear "Original source removed" indicator) in both English LTR and Arabic RTL.
- **AC-6**: Concise `why` comments explain local cache, draft keying, and `ON DELETE SET NULL` citation survival rules, and `docs/learning/09-history-saved-question-bank.md` contains collapsible self quiz answers.

## Ratify
This decision was recorded by /develop, not deliberated. Run `/architect conversation history and saved bookmarks`
to deliberate and ratify it. Until then it stays flagged as an owed decision; it does not block marking the feature `done`.
