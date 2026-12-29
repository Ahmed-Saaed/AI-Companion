# Product Requirements Document — AI Companion

## 1. Product vision
A private, mobile-first knowledge companion that helps people find, connect, and understand information they have already collected.

**Core promise:** Ask questions of your own knowledge and see the evidence behind the answer.

## 2. Problem
People accumulate PDFs, notes, guides, research, course materials, and work documents. Finding a precise answer across those sources is slow. Generic AI chat can answer fluently but may not know the user's documents or show trustworthy provenance.

## 3. Target users
### Primary: Knowledge-heavy individual
A student, developer, researcher, consultant, or professional who regularly saves and revisits documents.

### Secondary: Independent professional
A freelancer or specialist who needs quick answers from proposals, briefs, references, and project documentation.

Do not build enterprise collaboration in MVP.

## 4. Core jobs to be done
- Add documents to a named knowledge space.
- Know whether each document is ready, processing, or failed.
- Ask a natural-language question about selected sources.
- Receive a useful answer with citations.
- Open a citation and inspect the source passage.
- Search for a concept even when exact wording is unknown.
- Save a useful answer or excerpt for later.
- Delete a source and its derived indexed content.

## 5. MVP scope
1. Authentication and private user account.
2. Knowledge spaces (create, rename, archive/delete).
3. Upload PDF, TXT, and Markdown; evaluate DOCX before committing.
4. Document list with processing status, retry, and deletion.
5. Text extraction, chunking, embeddings, and indexing.
6. Semantic search within a selected space.
7. AI conversations scoped to a selected knowledge space.
8. Streaming responses with source citations.
9. Conversation history.
10. Save answer/snippet to a lightweight saved-knowledge area.
11. Usage visibility and basic quotas.

## 6. Out of scope
- Multi-user shared workspaces and enterprise administration
- Autonomous agents that take external actions
- Web crawling and browser extension
- Complex rich-text editor
- Image understanding and audio transcription as core MVP requirements
- Full offline AI inference
- Guaranteed OCR for every scanned PDF
- Fine-tuning or training custom foundation models

## 7. Critical user journey
1. User signs in.
2. Creates a knowledge space, e.g. “React Native Learning”.
3. Uploads a PDF or text document.
4. Sees upload progress and processing state.
5. Receives confirmation when indexing is complete.
6. Opens chat scoped to that space.
7. Asks a specific question.
8. Sees streamed answer and citations.
9. Taps a citation to inspect the source title, page/section, and supporting excerpt.
10. Saves the answer or continues the conversation.

## 8. UX requirements
- Calm, premium, editorial product feel: a personal library, not a generic chatbot clone.
- Strong hierarchy between spaces, sources, conversations, and saved knowledge.
- Make source evidence first-class in the answer UI.
- Clearly label processing, failure, and stale-index states.
- Streaming should feel responsive without jumpy layout shifts.
- Design for long documents and long answers.
- Dark and light themes may be supported; choose a coherent visual system in Phase 0.
- English-first MVP, but avoid layouts that block Arabic and RTL later.

## 9. Functional requirements
- Every document belongs to an authorized owner and knowledge space.
- Uploads are validated server-side.
- Ingestion jobs are retryable and idempotent.
- Each indexed chunk retains document and location metadata.
- Retrieval is scoped by authorization and selected knowledge space.
- Every citation maps to a real retrieved chunk and source location.
- The system must gracefully answer that it lacks sufficient evidence.
- Deletion removes or schedules deletion of source and derived data per policy.

## 10. Non-functional requirements
- No cross-user data exposure.
- Bounded file size, processing time, token usage, and request rate.
- Observable latency and provider failures.
- Resilient background processing.
- Accessible mobile UX.
- Stable streaming under ordinary mobile network interruptions.
- Testable retrieval quality and citation correctness.

## 11. Success metrics
Track:
- Upload completion rate
- Ingestion success/failure rate and processing latency
- Search relevance on a fixed evaluation set
- Citation precision (whether cited passages support claims)
- Unsupported-answer rate
- Chat time-to-first-token and total response latency
- Cost per successful question and per indexed document
- User retry/error rate

Set numeric targets only after establishing a baseline and provider cost assumptions.
