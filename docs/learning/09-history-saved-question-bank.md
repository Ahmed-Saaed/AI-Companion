# Feature 9 Question Bank: Conversation History and Saved Bookmarks

Use these self check questions to verify your understanding of cursor pagination, local draft cache rules, cross tenant bookmark ownership, and citation survival when original sources are deleted.

### 1. Why do `saved_items` foreign keys use `ON DELETE SET NULL` instead of `ON DELETE CASCADE`?
<details>
<summary>Show answer</summary>

Because a bookmark is part of the user's personal knowledge collection, not a disposable derived cache. When the user deletes a large book to free storage quota or removes an old conversation thread, `ON DELETE SET NULL` clears `source_document_id`, `source_chunk_id`, or `source_message_id` while keeping `title`, `excerpt_markdown`, and `user_note` intact. `SavedService` then hydrates the item with `sourceAvailable: false` so the mobile UI renders a calm "Original source removed" badge instead of a broken link.

</details>

### 2. Why does `SavedService.createSavedItem` explicitly verify `ownerUserId` on `sourceMessageId` and `sourceChunkId` even though `saved_items` has a composite space foreign key?
<details>
<summary>Show answer</summary>

In `memory.schema.ts`, `source_message_id` and `source_chunk_id` are single column foreign keys (not composite tenant keys). Without an explicit `ownerUserId` check joined to active `conversations` or non deleted `documents`, a caller could guess or supply another user's UUID and attach a foreign excerpt to their own bookmark. Checking ownership first and returning `404` (`MESSAGE_NOT_FOUND` or `CHUNK_NOT_FOUND`) prevents both cross tenant data theft and resource enumeration.

</details>

### 3. Why are unsent chat drafts stored in `expo-sqlite/kv-store` while conversation history and saved bookmarks stay only in RTK Query memory?
<details>
<summary>Show answer</summary>

Unsent drafts must survive app backgrounding and unexpected process restarts because the server has never seen them yet. Storing them under `chat:draft:${userId}:${spaceId}:${conversationId ?? 'new'}` with a bounded `50` entry LRU index keeps storage bounded and isolates accounts, while `clearAllChatDrafts()` wipes every draft on Sign Out, `401`, or `403 ACCOUNT_DELETING`. Conversation history and saved bookmarks already live safely in PostgreSQL, so keeping them strictly in RTK Query memory avoids persisting private reading history to unencrypted local storage and lets `performLocalSessionWipe()` clear them instantaneously.

</details>

### 4. How does mobile pagination prevent loading huge conversation histories into memory?
<details>
<summary>Show answer</summary>

Both `GET /v1/spaces/:spaceId/conversations` and `GET /v1/spaces/:spaceId/conversations/:conversationId/messages` use deterministic microsecond timestamp + UUIDv7 cursor pagination (`limit + 1` fetch with tuple comparison `(ts, id) < (cursor.ts, cursor.id)`). On mobile, `ChatScreen` fetches only `20` conversation summaries and `30` messages per page, and fetches older threads or older messages strictly on demand via `useLazyListConversationsQuery` and `useLazyListMessagesQuery`.

</details>

### 5. Why does `PATCH /v1/spaces/:spaceId/conversations/:conversationId` set `title_is_auto = false`?
<details>
<summary>Show answer</summary>

Auto title generation on the first user question only overwrites a conversation title when `title_is_auto` is `true`. Once a user explicitly renames a thread (or provides an initial title), setting `title_is_auto = false` guarantees their custom title is never clobbered by subsequent messages.

</details>

### 6. Why is `POST /v1/saved-items` idempotent per `(ownerUserId, sourceMessageId)` and `(ownerUserId, sourceChunkId)`?
<details>
<summary>Show answer</summary>

Mobile networks frequently retry requests or users tap a bookmark button twice. Checking for an existing bookmark for the same source message or chunk and returning `{ savedItem, alreadySaved: true }` (while applying any updated `title` or `userNote`) prevents duplicate cards in `SavedLibraryScreen` without throwing confusing conflict errors.

</details>
