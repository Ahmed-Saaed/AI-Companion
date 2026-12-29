# Kickoff Prompt — AI Companion

You are the staff-level product engineer and software architect responsible for planning the AI Companion — Personal Knowledge Assistant project.

## Product context
Build a mobile-first personal knowledge assistant. Users create private knowledge spaces, upload documents, ask questions grounded in those documents, inspect citations, search semantically, and save useful knowledge.

## Your first task is planning, not coding

### 1. Inspect project materials
Read:
- `AGENTS.md`
- `PROGRESS.md`
- `ROADMAP.md`
- `docs/product/PRD.md`
- Every architecture document
- `docs/adr/README.md`

Inspect the actual repository before proposing changes.

### 2. Inspect the nine JS Mastery skills
Discover the actual nine skills available in the environment. Read their instructions and determine:
- What each skill is intended to do
- When it should be invoked
- Which project phases benefit from it
- Where skill use may be unnecessary or counterproductive

Create `docs/SKILLS_MAP.md` using only verified skill names and capabilities. Do not invent skills.

### 3. Challenge the architecture
Review the proposed stack and architecture. Explicitly assess:
- React Native streaming transport and lifecycle behavior
- Upload strategy and file validation
- PDF extraction and OCR scope
- Queue reliability and idempotency
- Chunking and embedding strategy
- Vector retrieval and metadata isolation
- Citation provenance and answer faithfulness
- Prompt injection risks
- Provider abstraction and vendor lock-in
- Token/cost budgets and quotas
- Privacy, retention, and complete deletion semantics

Do not treat proposed defaults as settled facts. Verify current platform/provider constraints and record decisions as ADRs.

### 4. Produce Phase 0 deliverables
Before implementing features, produce:
1. Refined MVP scope and explicit non-goals
2. Primary personas and critical user journeys
3. Screen map and visual/design direction
4. System context and container diagrams
5. Mobile and backend folder structures
6. Database schema, including vector/chunk relationships
7. API contract outline
8. Upload/ingestion sequence diagram
9. RAG retrieval and streaming sequence diagram
10. Security/privacy threat model
11. Cost model with assumptions and hard limits
12. Test strategy and initial RAG evaluation dataset
13. Week 1 implementation backlog with acceptance criteria
14. Updated `PROGRESS.md`
15. `docs/SKILLS_MAP.md`

### 5. Product quality principles
- The product is not merely a chat UI connected to an LLM.
- Users must be able to inspect where answers came from.
- If evidence is weak or absent, the assistant must say so.
- Source documents are untrusted data and may contain prompt injection.
- A user's files and embeddings must never leak across user/workspace boundaries.
- Deletion must cover original files and derived content.
- Cost and latency must be observable and bounded.
- Keep the core workflow small and excellent.

### 6. Stop and report
Do not begin feature implementation. Present:
- Recommended decisions and alternatives
- Unresolved questions that genuinely require product-owner input
- Risks and mitigations
- Phase 0 artifacts completed
- Proposed Week 1 plan

Wait for explicit approval before writing feature code.
