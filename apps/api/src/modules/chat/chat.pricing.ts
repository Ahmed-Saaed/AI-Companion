/**
 * WHY EXPLICIT MICRODOLLAR PER 1M TOKEN PRICING MAP:
 * Every managed embedding and chat generation records an auditable usage_ledger row.
 * Using integer microdollars ($1 = 1_000_000 microUSD) avoids floating-point drift, while
 * BYOK mode always records 0 microUSD because the user pays their provider directly.
 */
import type { AccountQuotaMode } from '@ai-companion/shared';

interface ModelTokenRateMicroUsdPerMillion {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
}

const MODEL_PRICING_MAP: Readonly<Record<string, ModelTokenRateMicroUsdPerMillion>> = {
  'gpt-4.1-mini': { inputPerMillion: 400_000, outputPerMillion: 1_600_000 },
  'gemini-2.5-flash': { inputPerMillion: 150_000, outputPerMillion: 600_000 },
  'text-embedding-3-small': { inputPerMillion: 20_000, outputPerMillion: 0 },
  'gemini-embedding-001': { inputPerMillion: 0, outputPerMillion: 0 },
};

export function estimateUsageMicroUsd(params: {
  readonly quotaMode: AccountQuotaMode;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}): number {
  if (params.quotaMode === 'byok') {
    return 0;
  }
  const rates = MODEL_PRICING_MAP[params.model];
  if (!rates) {
    return 0;
  }
  const inputCost = (params.inputTokens * rates.inputPerMillion) / 1_000_000;
  const outputCost = (params.outputTokens * rates.outputPerMillion) / 1_000_000;
  return Math.ceil(inputCost + outputCost);
}
