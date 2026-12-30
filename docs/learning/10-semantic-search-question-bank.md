# Feature 10 Self Quiz: Bilingual Semantic Search

Test your understanding of the architecture, ranking, Arabic highlighting, caching, and memory bounded navigation behind Feature 10 (`Spec 0009`).

---

### 1. Why does `PostgresHybridRetrievalAdapter` dispatch semantic search through literal `embedding_model` SQL branches instead of a bound `$1` parameter?

<details>
<summary>Show answer</summary>

`document_chunk_embeddings` has two partial HNSW indexes (`WHERE embedding_model = 'text-embedding-3-small'` and `WHERE embedding_model = 'gemini-embedding-001'`). PostgreSQL's query planner only proves a query matches a partial index when the `WHERE` clause contains the matching literal constant. Passing `embedding_model` as a bound parameter prevents partial HNSW index selection and can force a sequential scan.

</details>

---

### 2. Why is `maxSemanticDistance` (`0.72`) filtered in TypeScript after fetching `LIMIT semanticTopK` from HNSW rather than adding a cosine distance predicate inside SQL `WHERE`?

<details>
<summary>Show answer</summary>

Because the top-K HNSW rows are already sorted in ascending cosine distance order, filtering `row.semanticDistance <= maxSemanticDistance` in TypeScript over at most `40` rows is mathematically identical and `O(K)`, while keeping the SQL query strictly `ORDER BY embedding <=> $vec LIMIT K` so PostgreSQL reliably uses the partial HNSW index instead of falling back to a sequential scan.

</details>

---

### 3. Why does `PostgresHybridRetrievalAdapter` suppress the sanitized `OR` lexical fallback when the user's query contains double quotes?

<details>
<summary>Show answer</summary>

Double quotes signal an exact phrase search (`websearch_to_tsquery` phrase operator). If the exact phrase does not exist in any chunk, falling back to an `OR` query would return loosely matching individual words and violate the user's explicit exact phrase intent.

</details>

---

### 4. How does `buildSearchExcerpt` highlight vocalized Arabic text (`الإِسْلَامِ`, `مَعْرِفَةَ`) when the user searches without diacritics (`الاسلام معرفه`), without breaking glyphs or UTF-16 surrogate pairs?

<details>
<summary>Show answer</summary>

It walks the original chunk codepoint by codepoint, tracking each codepoint's original UTF-16 `[origStart, origEnd)` span. As it applies per-codepoint `NFKC`, strips diacritics and tatweel, folds Alef/Teh Marbuta/Alef Maksura, and collapses whitespace, it attaches trailing combining diacritics (`[\u064B-\u065F\u0670]`) onto the preceding base character's `origEnd`. Matches found in the normalized string map back to exact original UTF-16 ranges, and window boundaries check for UTF-16 low surrogates so surrogate pairs are never split.

</details>

---

### 5. Why does `RedisQueryEmbeddingCache` key vectors by `SHA-256(embeddingModel + ':' + normalizeArabicSearchText(query).toLowerCase())` and wrap every Redis call in a `250 ms` fail-open timeout?

<details>
<summary>Show answer</summary>

1. Hashing prevents raw user search queries (private personal topics) from ever being stored in Redis keys or values.
2. Normalizing Arabic variants and lowercasing ASCII maximizes cache hits when toggling format/document filters or re-running queries with different capitalization.
3. Wrapping Redis reads/writes in a `250 ms` fail-open timeout (and failing open in `RedisOrMemoryThrottlerStorage`) ensures a Redis outage never turns search into HTTP `500`s.

</details>

---

### 6. Why does a missing BYOK key return `409 BYOK_KEY_REQUIRED` in `hybrid` mode instead of silently degrading to `exact` mode, while a runtime embedding timeout degrades cleanly?

<details>
<summary>Show answer</summary>

A missing BYOK key is a deterministic user configuration state that the user should know about so they can add their key or intentionally choose Exact words search. By contrast, a runtime `PROVIDER_TIMEOUT`, network error, or `5xx` is a transient upstream outage; degrading cleanly to `exact` lexical search with `degradedToExact: true` keeps the user's library searchable immediately while telling them honestly via a calm banner.

</details>

---

### 7. Why does Jump to source pass `aroundOrdinal` to `GET /v1/spaces/:spaceId/documents/:documentId/chunks` instead of paginating forward from chunk `0`?

<details>
<summary>Show answer</summary>

An 800-page book can have thousands of chunks. Loading chunks `0..ordinal-1` into mobile memory just to inspect a search hit at chunk `650` would waste bandwidth and risk OOM crashes. `aroundOrdinal` scans directly from `Math.max(0, aroundOrdinal - Math.floor(limit / 2))` using the unique `(document_id, ordinal)` index, returning at most `limit` chunks plus `hasPrevious`/`prevBeforeOrdinal` for upward paging via `beforeOrdinal`.

</details>

---

### 8. Why are recent searches stored in `expo-sqlite` under `search:recent:<userId>:<spaceId>` and cleared in `performLocalSessionWipe()`?

<details>
<summary>Show answer</summary>

Scoping by `(userId, spaceId)` prevents search history from leaking across spaces or accounts on a shared device. Calling `clearAllRecentSearches()` inside `performLocalSessionWipe()` guarantees that Sign Out, `401`, or `403 ACCOUNT_DELETING` wipes every local trace of private search queries alongside unsent chat and quick note drafts.

</details>
