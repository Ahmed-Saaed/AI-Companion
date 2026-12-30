# 0006. Grounded streaming chat and citations (Rationale)

## Context

> ⚠️ Premise note: Feature 7 depends directly on Feature 5 (Account sign in and private spaces, `Spec 0004`) and Feature 6 (Thin note upload and indexing, `Spec 0005`), both of which are currently designed and `in-progress`. This spec assumes Better Auth sessions, `knowledge_spaces`, `documents`, `document_chunks`, `document_chunk_embeddings`, and `AI_PROVIDER_MODE` exist as defined in Specs `0004` and `0005`.

AI Companion exists to help bilingual readers (English and Arabic) retrieve and understand their own books and notes with verifiable evidence. A thin chat wrapper over a large language model fails this mission in four ways: it blends unverified model memory with user notes, it fabricates or misattributes citations, it can be hijacked by prompt injection hidden inside uploaded documents, and it drops answers whenever a mobile phone switches networks or enters the background.

Four concrete forces shape this decision. First, the backend already runs NestJS 12 on Fastify with PostgreSQL 17 (`pgvector` partial HNSW indexes plus a stored bilingual `search_vector` GIN index) and Redis, and `packages/shared` already defines sequenced `GenerationStreamEvent` envelopes (`accepted`, `token`, `citation`, `usage`, `completed`, `failed`, `cancelled`). Second, mobile runs Expo SDK 58 where `expo/fetch` supports streaming `ReadableStream` responses without WebSockets, while cellular handoffs and OS backgrounding routinely sever long lived HTTP connections. Third, the app serves both paid managed users (OpenAI `gpt-4.1-mini` and `text-embedding-3-small`) and `$0.00` cost Free BYOK users (Google Gemini `gemini-2.5-flash` and `gemini-embedding-001` or OpenAI keys), so every retrieval and generation call must work cleanly across both providers without mixing vector spaces. Fourth, Slice 1 needs low latency and low wholesale token cost while still measuring bilingual retrieval recall, citation accuracy, refusal behavior, and prompt injection safety before Slice 2 adds full PDF and EPUB books.

## Options considered

### Option 1: Direct Fastify SSE streaming with hybrid RRF retrieval, strict XML prompt fencing, server verified inline citations, and `15` minute Redis Stream replay

Execute hybrid `pgvector` cosine search (`hnsw.iterative_scan = relaxed_order`, top `20`) and bilingual PostgreSQL full text search (top `20`), fuse results with Reciprocal Rank Fusion (`k = 60`), pack up to `8` chunks (`4,000` tokens), and fence them in escaped `<untrusted_source>` XML tags. Stream directly from `POST .../messages/stream` via raw Fastify SSE (`reply.hijack()`) while mirroring every sequenced event to a `15` minute Redis Stream so `GET /v1/generations/:id/events?afterSequence=N` recovers drops seamlessly. Verify `[n]` citation markers live across token boundaries, emit verified `citation` events, and strip hallucinated markers before saving.

**Pros**:
- Lowest time to first token (`1` mobile HTTP round trip) with full reconnect recovery across network drops and app backgrounding.
- Reuses PostgreSQL `pgvector`, GIN full text search, Redis, and Expo `expo/fetch` with zero new infrastructure services.
- Server side bracket verification, opening sentinel buffering, and full XML tag and attribute escaping eliminate fake citations and harden against indirect prompt injection at zero extra LLM cost.
- Works identically across managed OpenAI, BYOK Gemini (via native Node 22 `fetch`), and deterministic text sensitive offline `stub` mode.

**Cons**:
- Continuing generation briefly after a socket drop can spend output tokens if a user force closes the app instead of tapping Stop.
- Requires a small stateful bracket buffer (`CitationMarkerFilter`) and careful Redis Stream plus Postgres terminal state coordination.
- Skipping an LLM reranker in Slice 1 trades a small amount of top K precision on very noisy spaces for lower latency and lower cost.

### Option 2: Two step `202` JSON creation plus separate SSE endpoint, LLM reranker, and structured JSON output

Have `POST` return `202 Accepted` with a `generationId`, run an LLM reranker over top `16` RRF candidates to pick top `6`, ask the chat model for a strict JSON response `{ answer, citations }`, and stream via a separate `GET /v1/generations/:id/events` call.

**Pros**:
- Single SSE code path for both initial streaming and reconnects.
- LLM reranking can improve passage precision on large, overlapping document collections.
- Structured JSON guarantees citation schema shape without parsing inline `[n]` markers.

**Cons**:
- Adds an extra mobile network round trip plus `500` to `1,200` ms of reranker latency before the first token appears.
- Structured JSON output complicates smooth incremental token rendering and doubles token cost when paired with a reranker.

### Option 3: Simple stateless single turn SSE with pure vector search and no stream replay

Run pure `pgvector` cosine search (top `8`), stream directly from a single `POST` endpoint that aborts whenever the HTTP socket closes, and defer conversation history, Redis replay, and bilingual evaluation fixtures to later slices.

**Pros**:
- Fewest backend moving parts and fastest initial implementation.
- Zero Redis Stream state to manage or expire.

**Cons**:
- Pure vector search misses exact Arabic terms, names, and technical identifiers that bilingual FTS catches.
- Mobile network switches or app backgrounding permanently destroy in flight answers, violating mobile reliability goals.
- Without a bilingual evaluation dataset in Slice 1, retrieval and prompt regressions go unmeasured.

## Rationale

Option 1 directly satisfies every force in Context without adding a single new vendor or infrastructure component. Hybrid RRF over the already indexed `document_chunk_embeddings` (with `hnsw.iterative_scan = relaxed_order` and literal `embedding_model` filtering) and bilingual `search_vector` solves both conceptual and exact Arabic/English lookup in one fast PostgreSQL query, while the similarity pre gate (`0.25` floor when lexical matches are empty) avoids wasting LLM tokens on completely off topic questions. Streaming directly from `POST .../messages/stream` gives mobile readers immediate first token feedback, and decoupling LLM execution from socket closure via `15` minute Redis Streams plus automatic Postgres fallback on `410 STREAM_EXPIRED` turns fragile mobile networks into a non issue. Finally, server side `[n]` verification and escaped XML source fences uphold the core product promise of verifiable, injection resistant answers across both OpenAI and Google Gemini.
