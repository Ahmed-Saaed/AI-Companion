/**
 * Optional live provider cross-lingual evaluation script (EN -> AR and AR -> EN).
 * Run manually when calibrating SEARCH_CONFIG.maxSemanticDistance against OpenAI or Gemini:
 *   OPENAI_API_KEY=... pnpm --filter @ai-companion/api eval:search:live
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEARCH_CONFIG } from '@ai-companion/shared';
import { RoutingEmbeddingAdapter } from '../src/infrastructure/ai/embedding.adapters.js';

interface CorpusItem {
  chunkId: string;
  content: string;
}

function cosineDistance(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return Math.max(0, 1 - dot);
}

async function main() {
  const apiKey = process.env['OPENAI_API_KEY']?.trim();
  if (!apiKey) {
    console.error('Set OPENAI_API_KEY to run live cross-lingual search evaluation.');
    process.exit(1);
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const dataset = JSON.parse(
    readFileSync(resolve(here, '../evals/search-eval-v1.json'), 'utf8'),
  ) as { corpus: CorpusItem[] };

  const adapter = new RoutingEmbeddingAdapter('live');
  const credential = { quotaMode: 'managed' as const, provider: 'openai' as const, apiKey };
  const model = 'text-embedding-3-small' as const;

  const corpusEmbeds = await adapter.embedBatch({
    credential,
    model,
    purpose: 'document',
    texts: dataset.corpus.map((c) => c.content),
  });

  const crossLingualQueries = [
    { query: 'social solidarity and rise of dynasties', expected: 'c-ar-asabiyyah' },
    { query: 'المراجعة المتباعدة وتثبيت الذاكرة طويلة المدى', expected: 'c-en-memory' },
  ];

  let hits = 0;
  for (const item of crossLingualQueries) {
    const qEmbed = await adapter.embedBatch({
      credential,
      model,
      purpose: 'query',
      texts: [item.query],
    });
    const ranked = dataset.corpus
      .map((c, idx) => ({
        chunkId: c.chunkId,
        distance: cosineDistance(qEmbed.vectors[0]!, corpusEmbeds.vectors[idx]!),
      }))
      .filter((r) => r.distance <= SEARCH_CONFIG.maxSemanticDistance)
      .sort((a, b) => a.distance - b.distance);

    const topId = ranked[0]?.chunkId;
    const passed = topId === item.expected;
    if (passed) hits += 1;
    process.stdout.write(
      `${passed ? 'PASS' : 'FAIL'} | "${item.query}" -> top=${topId ?? 'none'} (dist=${ranked[0]?.distance.toFixed(3) ?? 'n/a'})\n`,
    );
  }

  process.stdout.write(`Cross-lingual top-1 accuracy: ${hits}/${crossLingualQueries.length}\n`);
}

void main();
