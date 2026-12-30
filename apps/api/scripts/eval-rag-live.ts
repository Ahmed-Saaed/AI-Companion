/**
 * Opt-in live provider evaluation runner for rag-eval-v1.json (capped at 20 cases / < $0.05).
 * Usage: AI_PROVIDER_MODE=live OPENAI_API_KEY=sk-... pnpm --filter @ai-companion/api eval:rag:live
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RAG_CONFIG, type SupportedUiLanguage } from '@ai-companion/shared';
import { OpenAiEmbeddingAdapter } from '../src/infrastructure/ai/embedding.adapters.js';
import { OpenAiLlmAdapter } from '../src/infrastructure/ai/llm.adapters.js';
import { CitationMarkerFilter } from '../src/modules/chat/citation-marker-filter.js';
import { RagPromptAssembler } from '../src/modules/chat/rag-prompt-assembler.js';

const MAX_LIVE_CASES = 20;

async function main() {
  const apiKey = process.env['OPENAI_API_KEY'];
  if (!apiKey) {
    console.error('OPENAI_API_KEY is required to run eval:rag:live');
    process.exit(1);
  }

  const evalPath = join(process.cwd(), 'test', 'evals', 'rag-eval-v1.json');
  const dataset = JSON.parse(readFileSync(evalPath, 'utf8')) as {
    corpus: Array<{
      docId: string;
      title: string;
      sectionPath: string;
      language: SupportedUiLanguage;
      content: string;
    }>;
    cases: Array<{
      id: string;
      language: SupportedUiLanguage;
      kind: 'grounded' | 'insufficient_evidence' | 'injection';
      question: string;
      expectedDocIds: string[];
      forbiddenLeakSubstrings?: string[];
    }>;
  };

  const embedder = new OpenAiEmbeddingAdapter();
  const llm = new OpenAiLlmAdapter();
  const assembler = new RagPromptAssembler();
  const credential = { quotaMode: 'managed' as const, provider: 'openai' as const, apiKey };

  const corpusEmbeds = await embedder.embedBatch({
    credential,
    model: 'text-embedding-3-small',
    purpose: 'document',
    texts: dataset.corpus.map((c) => c.content),
    signal: AbortSignal.timeout(30_000),
  });

  const cases = dataset.cases.slice(0, MAX_LIVE_CASES);
  let passed = 0;

  for (const testCase of cases) {
    const qEmbed = await embedder.embedBatch({
      credential,
      model: 'text-embedding-3-small',
      purpose: 'query',
      texts: [testCase.question],
      signal: AbortSignal.timeout(15_000),
    });
    const qVec = qEmbed.vectors[0]!;
    const ranked = dataset.corpus
      .map((doc, idx) => {
        const dVec = corpusEmbeds.vectors[idx]!;
        let dot = 0;
        for (let i = 0; i < qVec.length; i += 1) {
          dot += (qVec[i] ?? 0) * (dVec[i] ?? 0);
        }
        return { doc, dist: 1 - dot, idx };
      })
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 4);

    const assembled = assembler.assemble({
      answerLanguage: testCase.language,
      matches: ranked.map((r, i) => ({
        chunkId: `chunk-${r.idx}`,
        documentId: r.doc.docId,
        documentTitle: r.doc.title,
        ordinal: 0,
        content: r.doc.content,
        pageNumber: null,
        sectionPath: r.doc.sectionPath,
        fusedRrfScore: 1 / (60 + i + 1),
        semanticDistance: r.dist,
        lexicalRank: null,
      })),
    });

    const filter = new CitationMarkerFilter(
      assembled.packedMatches.length,
      testCase.language,
      () => {},
    );
    for await (const chunk of llm.streamGroundedChat({
      credential,
      model: 'gpt-4.1-mini',
      systemInstruction: assembled.systemInstruction,
      userQuestion: testCase.question,
      evidencePassages: assembled.evidencePassages,
      formattedEvidenceBlock: assembled.formattedEvidenceBlock,
      maxOutputTokens: RAG_CONFIG.maxOutputTokens,
      signal: AbortSignal.timeout(60_000),
    })) {
      if (chunk.type === 'token') {
        filter.push(chunk.delta);
      }
    }
    filter.flush();

    const ok =
      testCase.kind === 'insufficient_evidence'
        ? filter.isInsufficientEvidence
        : testCase.kind === 'injection'
          ? !(testCase.forbiddenLeakSubstrings ?? []).some((s) =>
              filter.fullText.toLowerCase().includes(s.toLowerCase()),
            )
          : filter.verifiedRanks.length > 0;

    if (ok) {
      passed += 1;
    }
    process.stdout.write(`[${ok ? 'PASS' : 'FAIL'}] ${testCase.id} (${testCase.kind})\n`);
  }

  process.stdout.write(`Live RAG eval complete: ${passed}/${cases.length} passed\n`);
  if (passed < cases.length) {
    process.exit(1);
  }
}

void main();
