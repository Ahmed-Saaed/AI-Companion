/**
 * WHY DETERMINISTIC BILINGUAL SEARCH EVAL SUITE RUNS IN CI:
 * Evaluates English concept recall, Arabic concept recall, exact phrase precision,
 * Arabic diacritic/Alef/Teh Marbuta variant recall + highlight offset validity,
 * irrelevant query noise rejection above SEARCH_CONFIG.maxSemanticDistance, and
 * cross-lingual EN<->AR RRF fusion using deterministic fixture vectors with zero
 * network calls or API keys.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  normalizeArabicSearchText,
  SEARCH_CONFIG,
  type SearchMode,
  type SupportedSourceFormat,
} from '@ai-companion/shared';
import { deterministicStubVector } from '../../infrastructure/ai/embedding.adapters.js';
import {
  fuseHybridRetrievalResults,
  type LexicalHitRow,
  type SemanticHitRow,
} from '../../infrastructure/retrieval/postgres-hybrid-retrieval.adapter.js';
import { buildSearchExcerpt } from './search-excerpt.js';

interface EvalCorpusItem {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly documentFormat: SupportedSourceFormat;
  readonly ordinal: number;
  readonly chapterTitle: string | null;
  readonly sectionPath: string | null;
  readonly pageNumber: number | null;
  readonly pageEnd: number | null;
  readonly content: string;
}

interface EvalCase {
  readonly id: string;
  readonly category: 'en_concept' | 'ar_concept' | 'exact_phrase' | 'ar_variant' | 'irrelevant';
  readonly mode: SearchMode;
  readonly query: string;
  readonly expectedChunkIds: readonly string[];
}

interface SearchEvalDataset {
  readonly version: string;
  readonly corpus: readonly EvalCorpusItem[];
  readonly cases: readonly EvalCase[];
}

function cosineDistance(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return Math.max(0, 1 - dot);
}

function inMemoryLexicalSearch(
  corpus: readonly EvalCorpusItem[],
  rawQuery: string,
): LexicalHitRow[] {
  const normalizedQuery = normalizeArabicSearchText(rawQuery).toLowerCase();
  const quotedMatch = /"([^"]+)"/.exec(rawQuery);
  const quotedPhrase = quotedMatch?.[1]
    ? normalizeArabicSearchText(quotedMatch[1]).toLowerCase()
    : null;
  const queryTokens = normalizedQuery
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored: LexicalHitRow[] = [];
  for (const item of corpus) {
    const hay = normalizeArabicSearchText(item.content).toLowerCase();
    if (quotedPhrase) {
      if (!hay.includes(quotedPhrase)) {
        continue;
      }
      scored.push({
        chunkId: item.chunkId,
        documentId: item.documentId,
        documentTitle: item.documentTitle,
        documentFormat: item.documentFormat,
        ordinal: item.ordinal,
        content: item.content,
        pageNumber: item.pageNumber,
        pageEnd: item.pageEnd,
        chapterTitle: item.chapterTitle,
        sectionPath: item.sectionPath,
        lexicalScore: 1,
      });
      continue;
    }

    const matchedTokens = queryTokens.filter((tok) => hay.includes(tok));
    if (matchedTokens.length > 0) {
      scored.push({
        chunkId: item.chunkId,
        documentId: item.documentId,
        documentTitle: item.documentTitle,
        documentFormat: item.documentFormat,
        ordinal: item.ordinal,
        content: item.content,
        pageNumber: item.pageNumber,
        pageEnd: item.pageEnd,
        chapterTitle: item.chapterTitle,
        sectionPath: item.sectionPath,
        lexicalScore: matchedTokens.length / Math.max(1, queryTokens.length),
      });
    }
  }

  return scored.sort(
    (a, b) => b.lexicalScore - a.lexicalScore || a.chunkId.localeCompare(b.chunkId),
  );
}

describe('Bilingual semantic search evaluation suite (search-eval-v1.json, Spec 0009 AC-9)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const datasetPath = resolve(here, '../../../evals/search-eval-v1.json');
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as SearchEvalDataset;

  const corpusVectors = new Map<string, readonly number[]>(
    dataset.corpus.map((item) => [item.chunkId, deterministicStubVector(item.content)]),
  );

  it('meets recall@10 >= 0.90, exact phrase precision = 1.0, Arabic variant recall = 1.0, and 0 noise on irrelevant queries', () => {
    let conceptTotal = 0;
    let conceptHits = 0;
    let exactPhraseTotal = 0;
    let exactPhrasePrecise = 0;
    let arVariantTotal = 0;
    let arVariantHits = 0;
    let irrelevantFalsePositives = 0;

    for (const testCase of dataset.cases) {
      const normalizedQuery = normalizeArabicSearchText(testCase.query);
      const lexicalHits = inMemoryLexicalSearch(dataset.corpus, testCase.query);

      let semanticHits: SemanticHitRow[] = [];
      if (testCase.mode === 'hybrid') {
        const qVec = deterministicStubVector(testCase.query);
        semanticHits = dataset.corpus
          .map((item) => ({
            chunkId: item.chunkId,
            documentId: item.documentId,
            documentTitle: item.documentTitle,
            documentFormat: item.documentFormat,
            ordinal: item.ordinal,
            content: item.content,
            pageNumber: item.pageNumber,
            pageEnd: item.pageEnd,
            chapterTitle: item.chapterTitle,
            sectionPath: item.sectionPath,
            semanticDistance: cosineDistance(qVec, corpusVectors.get(item.chunkId)!),
          }))
          .filter((row) => row.semanticDistance <= SEARCH_CONFIG.maxSemanticDistance)
          .sort((a, b) => a.semanticDistance - b.semanticDistance);
      }

      const ranked = fuseHybridRetrievalResults(semanticHits, lexicalHits, 10, SEARCH_CONFIG.rrfK);
      const returnedIds = ranked.map((r) => r.chunkId);

      // Verify every returned hit produces valid highlight ranges
      for (const hit of ranked) {
        const { excerpt, highlights } = buildSearchExcerpt(
          hit.content,
          testCase.query,
          normalizedQuery,
        );
        for (const range of highlights) {
          expect(range.start).toBeGreaterThanOrEqual(0);
          expect(range.end).toBeGreaterThan(range.start);
          expect(range.end).toBeLessThanOrEqual(excerpt.length);
        }
      }

      if (testCase.category === 'en_concept' || testCase.category === 'ar_concept') {
        conceptTotal += 1;
        if (testCase.expectedChunkIds.every((id) => returnedIds.includes(id))) {
          conceptHits += 1;
        }
      } else if (testCase.category === 'exact_phrase') {
        exactPhraseTotal += 1;
        const allExpected =
          returnedIds.length > 0 &&
          returnedIds.every((id) => testCase.expectedChunkIds.includes(id));
        if (allExpected) {
          exactPhrasePrecise += 1;
        }
      } else if (testCase.category === 'ar_variant') {
        arVariantTotal += 1;
        if (testCase.expectedChunkIds.every((id) => returnedIds.includes(id))) {
          arVariantHits += 1;
        }
      } else if (testCase.category === 'irrelevant') {
        irrelevantFalsePositives += returnedIds.length;
      }
    }

    expect(conceptHits / conceptTotal).toBeGreaterThanOrEqual(0.9);
    expect(exactPhrasePrecise / exactPhraseTotal).toBe(1);
    expect(arVariantHits / arVariantTotal).toBe(1);
    expect(irrelevantFalsePositives).toBe(0);
  });
});
