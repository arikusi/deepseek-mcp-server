/**
 * Cost Calculation Module
 * Handles pricing and cost formatting for DeepSeek API requests
 *
 * Model-aware, time-aware pricing per 1M tokens (USD), from DeepSeek's pricing
 * page (api-docs.deepseek.com/quick_start/pricing, checked 2026-12-25):
 *
 *                       off-peak                     peak
 * deepseek-flash       hit 0.003 miss 0.15 out 0.60  hit 0.006 miss 0.30 out 1.20
 * deepseek-v4-pro      hit 0.022 miss 0.66 out 1.98  hit 0.044 miss 1.32 out 3.96
 *
 * Peak is 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday, except on Chinese
 * public holidays. Everything else, weekends included, is off-peak.
 *
 * deepseek-v4-flash, deepseek-chat and deepseek-reasoner are legacy names that
 * DeepSeek serves with deepseek-flash and bills at the Flash price.
 *
 * Runtime-neutral: the Cloudflare Worker imports this file too.
 */

/**
 * Pricing structure for a model
 */
export interface ModelPricing {
  cache_hit: number;
  cache_miss: number;
  output: number;
}

export type PricingTier = 'peak' | 'off-peak';

/** Rates for both billing tiers of one model */
export interface TieredPricing {
  'off-peak': ModelPricing;
  peak: ModelPricing;
}

const FLASH_PRICING: TieredPricing = {
  'off-peak': { cache_hit: 0.003, cache_miss: 0.15, output: 0.6 },
  peak: { cache_hit: 0.006, cache_miss: 0.3, output: 1.2 },
};

const PRO_PRICING: TieredPricing = {
  'off-peak': { cache_hit: 0.022, cache_miss: 0.66, output: 1.98 },
  peak: { cache_hit: 0.044, cache_miss: 1.32, output: 3.96 },
};

/** Flash pricing is also the default for unknown models (cheapest, most common) */
export const DEFAULT_PRICING: TieredPricing = FLASH_PRICING;

/** Per-model pricing map. Every other name is served by Flash. */
export const MODEL_PRICING: Record<string, TieredPricing> = {
  'deepseek-flash': FLASH_PRICING,
  'deepseek-v4-pro': PRO_PRICING,
};

/** UTC hour ranges [start, end) that bill at the peak rate on weekdays */
const PEAK_WINDOWS_UTC: ReadonlyArray<readonly [number, number]> = [
  [1, 4],
  [6, 10],
];

/**
 * Weekdays that are public holidays in China, as announced by the State Council
 * each November for the following year. Only weekdays are listed, since weekends
 * are off-peak anyway. The peak windows fall on the same calendar date in UTC
 * and in Beijing, so UTC dates are enough. A year missing here is priced as if
 * it had no holidays, which can only overstate the cost.
 *
 * 2027: gov.cn, notice 2026 No. 10, 5 November 2026
 */
const CHINA_WEEKDAY_HOLIDAYS: ReadonlySet<string> = new Set([
  '2027-01-01',
  '2027-02-05',
  '2027-02-08',
  '2027-02-09',
  '2027-02-10',
  '2027-02-11',
  '2027-02-12',
  '2027-04-05',
  '2027-05-03',
  '2027-05-04',
  '2027-05-05',
  '2027-06-09',
  '2027-09-15',
  '2027-10-01',
  '2027-10-04',
  '2027-10-05',
  '2027-10-06',
  '2027-10-07',
]);

/**
 * Which billing tier applies at a given instant. Takes the instant as a
 * parameter so callers and tests can pin it instead of reading the clock.
 */
export function getPricingTier(at: Date = new Date()): PricingTier {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return 'off-peak';
  if (CHINA_WEEKDAY_HOLIDAYS.has(at.toISOString().slice(0, 10))) return 'off-peak';
  const hour = at.getUTCHours();
  return PEAK_WINDOWS_UTC.some(([start, end]) => hour >= start && hour < end)
    ? 'peak'
    : 'off-peak';
}

/** Both tiers for a model. Versioned names such as deepseek-v4-pro-0813 count. */
export function getTieredPricing(model?: string): TieredPricing {
  return model?.startsWith('deepseek-v4-pro') ? PRO_PRICING : DEFAULT_PRICING;
}

/**
 * Cost breakdown for a request
 */
export interface CostBreakdown {
  inputCost: number;
  outputCost: number;
  totalCost: number;
  cacheHitRatio?: number;
  cacheSavings?: number;
  /** Billing tier the rates were taken from */
  tier?: PricingTier;
}

/**
 * Calculate cost for a request based on token usage.
 * Supports cache hit/miss pricing. If cache fields are absent,
 * treats all input tokens as cache miss (backward compatible).
 */
export function calculateCost(usage: {
  prompt_tokens: number;
  completion_tokens: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
}, model?: string, at: Date = new Date()): CostBreakdown {
  const {
    prompt_tokens,
    completion_tokens,
    prompt_cache_hit_tokens,
    prompt_cache_miss_tokens,
  } = usage;

  const tier = getPricingTier(at);
  const pricing = getTieredPricing(model)[tier];

  let inputCost: number;
  let cacheHitRatio: number | undefined;
  let cacheSavings: number | undefined;

  if (
    prompt_cache_hit_tokens !== undefined &&
    prompt_cache_miss_tokens !== undefined
  ) {
    // Cache-aware pricing
    const hitCost =
      (prompt_cache_hit_tokens / 1_000_000) * pricing.cache_hit;
    const missCost =
      (prompt_cache_miss_tokens / 1_000_000) * pricing.cache_miss;
    inputCost = hitCost + missCost;

    if (prompt_tokens > 0) {
      cacheHitRatio = prompt_cache_hit_tokens / prompt_tokens;
    }

    // Savings = what all-miss would cost minus actual cost
    const allMissCost = (prompt_tokens / 1_000_000) * pricing.cache_miss;
    cacheSavings = allMissCost - inputCost;
  } else {
    // Backward compatible: treat all input as cache miss
    inputCost = (prompt_tokens / 1_000_000) * pricing.cache_miss;
  }

  const outputCost = (completion_tokens / 1_000_000) * pricing.output;

  return {
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost,
    cacheHitRatio,
    cacheSavings,
    tier,
  };
}

/** Add up the attempts of one request. The tier is the last attempt's. */
export function sumCosts(costs: CostBreakdown[]): CostBreakdown {
  const sum = (pick: (cost: CostBreakdown) => number | undefined) =>
    costs.reduce((total, cost) => total + (pick(cost) ?? 0), 0);
  const last = costs[costs.length - 1];
  return {
    inputCost: sum((cost) => cost.inputCost),
    outputCost: sum((cost) => cost.outputCost),
    totalCost: sum((cost) => cost.totalCost),
    cacheHitRatio: last?.cacheHitRatio,
    cacheSavings: last?.cacheSavings === undefined ? undefined : sum((cost) => cost.cacheSavings),
    tier: last?.tier,
  };
}

/**
 * Format cost as readable USD string with optional cache savings info
 */
export function formatCost(breakdown: CostBreakdown): string {
  const cost = breakdown.totalCost;
  let formatted: string;

  if (cost < 0.01) {
    // Most Flash calls cost less than a hundredth of a cent
    formatted = `$${cost.toFixed(6)}`;
  } else {
    formatted = `$${cost.toFixed(2)}`;
  }

  if (breakdown.tier) {
    formatted += ` at ${breakdown.tier} rates`;
  }

  if (
    breakdown.cacheHitRatio !== undefined &&
    breakdown.cacheHitRatio > 0 &&
    breakdown.cacheSavings !== undefined &&
    breakdown.cacheSavings > 0
  ) {
    const pct = Math.round(breakdown.cacheHitRatio * 100);
    formatted += ` (cache hit: ${pct}%, saved ~$${breakdown.cacheSavings.toFixed(4)})`;
  }

  return formatted;
}
