# 01. Stack and Architecture Question Bank

Test your understanding of our Phase 0 foundation decisions (`Spec 0001`) before moving to the next slice. Try answering each question in your own words first, then open the answer to compare.

---

### 1. Why does `.npmrc` set `node-linker=hoisted`, and why does `packages/shared` compile to `dist/` instead of exporting raw `.ts` files?

<details>
<summary>Show answer</summary>

React Native, Expo autolinking, Metro bundler, and Android Gradle on Windows assume a flat `node_modules` tree. Default isolated `.pnpm` symlink directories can load two separate copies of `react` or `react-native` and hit Windows `MAX_PATH` (`260` character) path limits during native Android builds. Meanwhile, `apps/api` runs native Node.js `22` ESM (`NodeNext`), which requires real `.js` files at runtime, whereas `apps/mobile` bundles TypeScript through Metro. Compiling `packages/shared` to `dist/index.js` and `dist/index.d.ts` gives Node valid ESM JavaScript and gives both workspaces strict `.d.ts` types from one shared Zod contract package.

</details>

---

### 2. Why do domain modules in `apps/api` inject vendor adapters using `Symbol.for(...)` tokens instead of TypeScript interfaces or vendor SDK classes?

<details>
<summary>Show answer</summary>

TypeScript interfaces disappear completely when compiled to JavaScript, so NestJS cannot read an interface name from constructor metadata at runtime. Exporting unique `Symbol.for(...)` tokens (`LLM_PROVIDER_PORT`, `EMBEDDING_PROVIDER_PORT`, `VECTOR_RETRIEVAL_PORT`, and the rest of the `10` ports) lets domain services depend strictly on pure TypeScript port interfaces while NestJS swaps concrete implementations (`InfrastructureStubsModule` in offline dev/tests, or real OpenAI, Gemini, R2, and BullMQ adapters in live mode) without changing a single line of business logic.

</details>

---

### 3. Why did we choose Drizzle ORM on Neon PostgreSQL (`pgvector >= 0.8.0`) over Prisma or a separate vector database?

<details>
<summary>Show answer</summary>

Keeping users, knowledge spaces, chunks, `pgvector` embeddings, full text search vectors, conversations, usage ledgers, and the job outbox inside one PostgreSQL database gives single query ownership filtering and atomic transactional deletes without cross system drift. Drizzle ORM provides native TypeScript definitions for `vector(1536)` columns, partial HNSW indexes, and cosine distance SQL expressions, whereas Prisma still forces raw untyped `$queryRaw` strings for vector indexes and similarity operators.

</details>

---

### 4. How can OpenAI `text-embedding-3-small` and BYOK Google `gemini-embedding-001` share a `vector(1536)` column safely without corrupting search results?

<details>
<summary>Show answer</summary>

Two safeguards work together:
1. **Dimensional and L2 alignment**: `text-embedding-3-small` natively outputs unit normalized `1536` dimension vectors, while `gemini-embedding-001` supports Matryoshka truncation (`outputDimensionality: 1536`) paired with explicit unit L2 normalization inside `GeminiEmbeddingAdapter` and asymmetric `'document' | 'query'` task hints.
2. **Strict per space model isolation**: Same length does not mean compatible meaning! Every `KnowledgeSpace` and chunk records its `embeddingProvider` and `embeddingModel`, partial HNSW indexes (`pgvector >= 0.8.0` with `hnsw.iterative_scan = relaxed_order`) partition by model, and `VectorRetrievalPort` requires `embeddingModel` on every search. Switching a space from OpenAI to a free Gemini BYOK key triggers a one tap background reindex from stored R2 originals rather than mixing vector spaces.

</details>

---

### 5. How does our free tier cost `$0.00` in wholesale AI tokens while supporting background book indexing across devices?

<details>
<summary>Show answer</summary>

Free accounts receive `0` managed tokens from our OpenAI keys and a bounded `50 MB` R2 storage cap. Free users supply their own free Google AI Studio Gemini key or OpenAI key (Bring Your Own Key) and can set personal token ceilings. To let background BullMQ workers index `500` page books after the phone locks, `CredentialVaultPort` encrypts user keys in PostgreSQL using `AES-256-GCM` envelope encryption (a unique random `32` byte data key per row, wrapped by a versioned server master keyring `CURRENT` + `PREVIOUS`, with `userId:keyId:provider` bound as Authenticated Additional Data). BullMQ Redis payloads store only `keyRecordId`, never plaintext keys.

</details>

---

### 6. Why do we stage background jobs in a PostgreSQL outbox table before pushing to BullMQ on fixed price Railway TCP Redis?

<details>
<summary>Show answer</summary>

If an HTTP handler updates PostgreSQL (`status = 'queued'` or `status = 'deleting'`) and calls `queue.add()` directly against Redis, a network blip or crash between the two calls leaves a stuck document or an orphaned storage file forever. Writing the outbox row inside the exact same PostgreSQL transaction guarantees atomicity. Flushing immediately on commit with a quiet `30` second `FOR UPDATE SKIP LOCKED` fallback sweep lets idle Neon Postgres scale to zero, and using fixed price Railway TCP Redis (`ioredis`) avoids the millions of paid per command idle polls that BullMQ triggers on pay per request Redis services.

</details>

---

### 7. Why must PDF (`unpdf`) and EPUB (`yauzl` + `fast-xml-parser`) parsing run on temp disk files inside isolated `worker_threads`?

<details>
<summary>Show answer</summary>

Uploaded books are untrusted binary files up to `50 MB` and `800` pages. Parsing them on the main Node event loop would freeze HTTP requests and SSE token streams, and loading whole archives into RAM (`Buffer` or `jszip`) invites out of memory crashes and zip bombs. Streaming R2 objects to temporary disk files, extracting EPUB entries incrementally with `yauzl` under strict uncompressed byte ratio caps, disabling XML entity expansion (`processEntities: false`), and capping concurrent `worker_threads` (`2` per worker container with `256 MB` V8 heap ceilings and hard timeouts) isolates parser failures cleanly.

</details>

---

### 8. Why does `apps/api/vitest.config.ts` use `unplugin-swc` instead of default Vite esbuild?

<details>
<summary>Show answer</summary>

NestJS `12` constructor dependency injection relies on TypeScript `emitDecoratorMetadata` (`design:paramtypes`) at runtime (except where explicit `@Inject(SYMBOL)` decorators are present). Standard Vite/esbuild transpilation strips decorator type metadata, causing injected services like `ConfigService` to arrive as `undefined` inside Vitest runs even when `nest build` works. `unplugin-swc` emits `decoratorMetadata: true` so Vitest matches production `tsc` output.

</details>

---

### 9. Why do we split `S3_INTERNAL_ENDPOINT` and `S3_PUBLIC_ENDPOINT` in local Docker development?

<details>
<summary>Show answer</summary>

In local development, `apps/api` and `worker.ts` run on your host (or inside Docker) and reach MinIO via `http://localhost:9000` (or `http://minio:9000`). Inside an Android emulator, however, `localhost` points to the emulated phone itself rather than your PC! Signing presigned `PUT` upload URLs against `S3_PUBLIC_ENDPOINT=http://10.0.2.2:9000` lets the Android mobile app upload directly to local MinIO while server side magic byte checks read through `S3_INTERNAL_ENDPOINT`.

</details>

---

### 10. Why do we show a separate privacy consent notice when a free user attaches a Google AI Studio BYOK key?

<details>
<summary>Show answer</summary>

Our own cloud infrastructure is co located in Europe (Railway EU West, Neon EU Central Frankfurt, and Cloudflare R2 with `eu` bucket jurisdiction), and our managed paid OpenAI API calls run with model training disabled. When a free user brings a personal free tier Google AI Studio key, however, chunk excerpts sent using their personal key fall under Google AI Studio's free tier terms (which permit Google to review or train on inputs outside our EU boundary). Being transparent and obtaining explicit consent up front keeps our privacy promise honest.

</details>
