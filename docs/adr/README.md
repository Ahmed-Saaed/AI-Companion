# Architecture Decision Records

Record significant decisions in separate files named `0001-short-title.md`.

Each ADR should include:
- Status: proposed | accepted | superseded
- Date
- Context/problem
- Decision
- Alternatives considered
- Consequences and trade-offs
- Validation plan

## Decisions required in Phase 0
1. LLM provider and model strategy
2. Embedding provider/model and vector dimensions
3. PostgreSQL + pgvector suitability and index strategy
4. Object storage provider and upload approach
5. Queue technology and worker deployment
6. SSE implementation feasibility in Expo/React Native
7. PDF parser and OCR scope
8. Chunking strategy and versioning
9. Retrieval evaluation baseline
10. Data retention, provider processing, and deletion policy
11. Authentication strategy
12. Monorepo vs separate repositories
13. English-first vs Arabic support scope
14. Android-first vs simultaneous iOS testing
15. Free-tier quotas and cost ceilings
