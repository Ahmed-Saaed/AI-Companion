# 0009. Bilingual semantic search (rationale)

## Context

Users upload English and Arabic books, PDFs, EPUBs, and personal notes into private knowledge spaces. Grounded chat (Spec 0006) already answers synthesized questions, and saved bookmarks (Spec 0008) preserve favorite answers and passages, but readers still lack a fast direct lookup tool. Often a user wants to find every passage discussing a concept (for example searching in English for an idea discussed in an Arabic chapter, or searching without remembering the exact phrasing) or locate an exact term or quote and jump straight to that chapter and page.

Several constraints shape this design:
- **Existing bilingual data model**: `document_chunks` already maintains a stored generated bilingual `search_vector` (Arabic `normalized_content` at weight A plus English raw `content` at weight B) with a GIN index, and `document_chunk_embeddings` already maintains partial HNSW cosine indexes isolated per `embedding_model` (`text-embedding-3-small` and `gemini-embedding-001`).
- **Cost and mobile network sensitivity**: Every hybrid search query embeds the query text using either the managed OpenAI budget or a user's BYOK key. Firing embedding calls on every keystroke or every filter chip tap would waste quota and create noisy race conditions on mobile networks.
- **Privacy and zero raw query leakage**: User search queries reveal sensitive personal reading interests. Queries should not appear in URL query strings, HTTP proxy access logs, application logs, or server side analytics tables.
- **Memory bounded mobile navigation**: Books can reach `800` pages and hundreds of chunks. Opening a search hit deep inside a book must not load all preceding chunks into mobile RAM.

## Options considered

### Option 1: Extend the existing PostgreSQL hybrid retrieval engine with search modes, Arabic aware excerpt highlighting, and Redis query vector caching

Reuse `PostgresHybridRetrievalAdapter` (partial HNSW + bilingual FTS + Reciprocal Rank Fusion) with a cosine distance relevance floor, add `Exact` lexical mode, compute focused excerpts and Arabic normalization aware UTF 16 highlight ranges in pure TypeScript, cache hashed query vectors in Redis for `5` minutes, and add `aroundOrdinal` chunk windowing on the existing chunks endpoint.

**Pros**:
- Zero database migrations, zero reindexing of existing books, and zero new external vendors or API keys.
- Fast filter toggling via the hashed Redis query vector cache without storing raw query text in Redis.
- Graceful degradation to `exact` mode if the embedding provider times out.
- Accurate highlighting across Arabic diacritics, Alef, and Teh Marbuta variants with zero HTML parsing risk on React Native.

**Cons**:
- No cross encoder neural reranker; ordering relies on RRF fusion and cosine distance thresholds.
- Does not support fuzzy edit distance typo matching (like `pg_trgm`) on short misspelled words in `exact` mode.

### Option 2: Add an external multilingual reranker API (Cohere Rerank or Jina Reranker)

Fetch top `40` candidates from PostgreSQL and send them to a hosted multilingual cross encoder reranker before returning results to mobile.

**Pros**:
- Can improve top 5 ordering on very large libraries with many near duplicate passages.

**Cons**:
- Introduces a new external vendor, API key, network hop (`300` to `800 ms` added latency), and per search cost outside the existing OpenAI/Gemini budget.
- Sends user document chunks to an additional third party processor, complicating privacy disclosures.

### Option 3: PostgreSQL `ts_headline()` highlighting with `GET` search endpoint and no query cache

Use `GET /v1/spaces/:spaceId/search?q=...`, let PostgreSQL `ts_headline()` emit `<mark>` HTML snippets, and call the embedding API on every request.

**Pros**:
- Fewer lines of TypeScript excerpt code and standard `GET` caching semantics.

**Cons**:
- Leaks raw user search queries into URL paths and proxy access logs.
- `ts_headline()` cannot easily map normalized Arabic `search_vector` matches back onto diacriticized raw `content` without mismatches, and forces HTML parsing on React Native.
- Toggling Book/Note or document filter chips re embeds the same query repeatedly.

## Rationale

Option 1 fits the project's constraints best. Your PostgreSQL 17 database already indexes every chunk with both partial HNSW cosine vectors and a stored bilingual GIN `tsvector`, so adding a dedicated search engine or external reranker would add operational overhead, latency, and privacy surface before any scale bottleneck exists.

Using `POST /v1/spaces/:spaceId/search` keeps sensitive queries out of URL access logs and supports clean structured filters (`formats`, `documentIds`). Pairing a `5` minute `SHA 256` keyed Redis query vector cache with explicit submit eliminates wasted embedding spend while making filter chip changes instant. Finally, computing excerpts and UTF 16 highlight offsets in pure TypeScript solves Arabic diacritic and Alef variant highlighting cleanly while keeping the mobile client free of HTML parsing, and `aroundOrdinal` chunk windowing honors the mobile memory budget when jumping deep into long books.
