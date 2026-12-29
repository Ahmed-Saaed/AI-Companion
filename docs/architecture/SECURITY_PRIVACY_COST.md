# Security, Privacy, and Cost Controls

## Data ownership and authorization
- Every space, document, chunk, conversation, message, and saved item must be scoped to its owner.
- Authorize every REST request and stream subscription on the server.
- Never trust client-supplied owner IDs or infer access from opaque IDs.
- Add tests for horizontal privilege escalation and cross-space retrieval leakage.
- Keep provider credentials server-side.

## File and parser security
- Validate size, MIME, extension, file signature, and parser behavior.
- Use private object storage and server-generated object keys.
- Use short-lived signed URLs with narrow permissions.
- Apply parser timeouts, memory limits, and isolation.
- Treat document contents as hostile prompt input.
- Never execute macros, embedded scripts, or active content.

## AI-specific risks
- Prompt injection in uploaded sources
- Data exfiltration through prompts or logs
- Cross-user retrieval leakage
- Provider-side retention and training policies
- Hallucinated or misleading citations
- Model output containing unsafe markup or malformed structured data
- Abuse of expensive endpoints

Mitigations:
- Treat retrieved text as untrusted evidence.
- No privileged tools in MVP chat flow.
- Strict authorization filters before retrieval.
- Output validation and safe rendering.
- Prompt/version tests and adversarial evaluation.
- Provider review and disclosed data-processing terms.

## Privacy and retention
Define before launch:
- What document content is sent to which AI provider
- Whether provider retention is disabled or limited
- Data region and residency constraints
- How long originals, extracted text, embeddings, messages, and logs are retained
- What deletion means and how long backup deletion takes
- Whether users can export their data
- Whether user content is used for product analytics or model improvement

Do not claim end-to-end encryption if the server must read content to extract, embed, and retrieve it.

## Cost controls
- Per-user daily/monthly token and ingestion quotas
- File/page/size limits
- Request rate limits and concurrency limits
- Max retrieval chunks and context tokens
- Model routing policy by task complexity
- Cache only where privacy and freshness semantics are safe
- Record provider, model, token usage, latency, and estimated cost
- Alert on abnormal spend and queue growth
- Fail gracefully when quota is exhausted

## Operational security
- Secrets via managed environment configuration
- Redact logs and telemetry
- Dependency and container scanning
- Backups and restore tests
- Audit important account and deletion events
- Incident response notes for data exposure/provider compromise
