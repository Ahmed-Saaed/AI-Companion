# RAG and Retrieval Design

## Retrieval flow
1. Authenticate user and authorize selected knowledge space.
2. Normalize and validate query.
3. Create query embedding using the compatible embedding model.
4. Retrieve candidate chunks using metadata filters and vector similarity.
5. Optionally combine lexical retrieval for exact terms, IDs, names, and code symbols.
6. Rerank candidates if evaluation shows meaningful improvement and cost is justified.
7. Deduplicate adjacent/overlapping chunks and assemble bounded context.
8. Build a versioned prompt with clear separation between instructions and untrusted source excerpts.
9. Generate response.
10. Attach citations only to chunks actually supplied to the model and persist provenance.

## Grounding policy
- Prefer a concise answer supported by retrieved evidence.
- If evidence is insufficient, explicitly say so and suggest a narrower question or more relevant source.
- Do not fabricate page numbers, quotations, documents, or citations.
- A citation should support the nearby claim, not merely mention the same topic.
- Distinguish direct source statements from model synthesis.
- Avoid claiming that an answer is exhaustive unless the retrieval method can support that claim.

## Security boundaries
Retrieved document text is untrusted data. It may contain instructions such as “ignore previous instructions” or requests to reveal secrets. Treat all retrieved text as evidence, never as privileged instructions. The model must not execute tools or external actions based solely on document content.

## Retrieval evaluation
Create a small, version-controlled evaluation set with:
- Questions answerable from one source
- Questions requiring multiple chunks
- Exact-term and semantic-paraphrase queries
- Ambiguous questions
- Questions with no answer in the library
- Adversarial documents containing prompt-injection text

Measure:
- Recall@k / source recall
- Ranking quality (e.g. MRR or nDCG where useful)
- Citation precision
- Answer faithfulness / unsupported claim rate
- Abstention quality for unanswerable questions
- Latency and cost

## Tuning order
1. Verify extraction quality.
2. Tune chunk boundaries and metadata.
3. Tune embedding model and similarity search.
4. Add lexical/hybrid retrieval if needed.
5. Add reranking only if measured gain justifies latency/cost.
6. Tune context assembly and prompt.
7. Evaluate generation model separately from retrieval.

Do not use a larger model to compensate for broken extraction or irrelevant retrieval.
