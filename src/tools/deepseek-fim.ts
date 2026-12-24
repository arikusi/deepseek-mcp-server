/**
 * Tool: deepseek_fim
 * Fill-in-the-Middle (FIM) completion with DeepSeek V4 models.
 * The model completes the text between a prefix (prompt) and an optional
 * suffix. Common uses: code completion, content infilling.
 *
 * FIM runs against the DeepSeek Beta completions endpoint in non-thinking
 * mode only, and the API caps output at 4K tokens.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getConfig } from '../config.js';
import { calculateCost } from '../cost.js';
import type { CallOptions, DeepSeekClient } from '../deepseek-client.js';
import { formatFinishNotice, formatRequestInfo } from '../format.js';
import { isLegacyModel } from '../models.js';
import { FimInputSchema, fimToolShape, type FimToolInput } from '../schemas.js';
import { COMPLETION_ANNOTATIONS, FIM_TOOL } from '../tool-info.js';
import { getErrorMessage } from '../types.js';
import { UsageTracker } from '../usage-tracker.js';
import { runCancellable, type ToolExtra } from './call-context.js';

const outputSchema = z.object({
  text: z.string(),
  model: z.string(),
  usage: z.object({
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    total_tokens: z.number(),
    prompt_cache_hit_tokens: z.number().optional(),
    prompt_cache_miss_tokens: z.number().optional(),
  }),
  finish_reason: z.string(),
  cost_usd: z.number().optional(),
  // Billing tier cost_usd was priced at (DeepSeek bills peak hours at 2x)
  pricing_tier: z.enum(['peak', 'off-peak']).optional(),
  routed_from: z.string().optional(),
  // Present only when the other model answered instead
  fallback: z
    .object({
      originalModel: z.string(),
      fallbackModel: z.string(),
      reason: z.string(),
    })
    .optional(),
});

export function registerFimTool(server: McpServer, client: DeepSeekClient): void {
  server.registerTool(
    FIM_TOOL.name,
    {
      title: FIM_TOOL.title,
      description:
        FIM_TOOL.description +
        'Includes automatic cost tracking and model fallback with circuit breaker resilience.',
      inputSchema: z.object(fimToolShape(getConfig().defaultModel)),
      outputSchema,
      annotations: COMPLETION_ANNOTATIONS,
    },
    async (rawInput: unknown, extra?: ToolExtra) => {
      try {
        const input = FimInputSchema.parse(rawInput);
        return await runCancellable(extra, (options) => handleFim(input, client, options));
      } catch (error: unknown) {
        console.error('[DeepSeek MCP] FIM Error:', getErrorMessage(error));
        return {
          content: [{ type: 'text' as const, text: `Error: ${getErrorMessage(error)}` }],
          isError: true,
        };
      }
    }
  );
}

async function handleFim(input: FimToolInput, client: DeepSeekClient, options: CallOptions) {
  // The same length guard as chat, across prompt + suffix
  const { maxMessageLength, showCostInfo } = getConfig();
  if (input.prompt.length + (input.suffix?.length ?? 0) > maxMessageLength) {
    throw new Error(`FIM prompt+suffix exceeds maximum length of ${maxMessageLength} characters`);
  }

  console.error(
    `[DeepSeek MCP] FIM request: model=${input.model}, prompt_len=${input.prompt.length}` +
      (input.suffix ? `, suffix_len=${input.suffix.length}` : '')
  );
  const { fallback, ...response } = await client.createFimCompletion(input, options);
  console.error(
    `[DeepSeek MCP] FIM response: tokens=${response.usage.total_tokens}, finish_reason=${response.finish_reason}`
  );

  const cost = calculateCost(response.usage, response.model);
  UsageTracker.getInstance().trackRequest(response.usage, cost.totalCost);

  const routedFrom = isLegacyModel(input.model) ? input.model : undefined;
  // Callers paste this text into a file, so any remark stays in the footer
  let text = response.text;
  if (showCostInfo) {
    text += formatFinishNotice(response.finish_reason);
    text += formatRequestInfo({
      usage: response.usage,
      model: response.model,
      cost,
      routed: routedFrom && `${routedFrom} -> deepseek-flash`,
      fallback,
    });
  }

  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: {
      ...response,
      cost_usd: parseFloat(cost.totalCost.toFixed(6)),
      pricing_tier: cost.tier,
      ...(routedFrom ? { routed_from: routedFrom } : {}),
      ...(fallback ? { fallback } : {}),
    },
  };
}
