/**
 * Tool: deepseek_chat
 * Chat completion with DeepSeek AI models
 * Supports multi-turn conversations via session_id
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getConfig } from '../config.js';
import { calculateCost, sumCosts, type CostBreakdown } from '../cost.js';
import type {
  CallOptions,
  ChatCompletionResponseWithFallback,
  DeepSeekClient,
} from '../deepseek-client.js';
import { formatAnswer, formatFinishNotice, formatRequestInfo } from '../format.js';
import { resolveJsonOutput, type JsonOutput, type SchemaReport } from '../json-output.js';
import { prepareSchema } from '../schema-validate.js';
import {
  ChatInputWithToolsSchema,
  ToolCallSchema,
  serverChatToolShape,
  type ChatToolInput,
} from '../schemas.js';
import { continueHistory, type SessionStore } from '../session.js';
import { CHAT_TOOL, COMPLETION_ANNOTATIONS } from '../tool-info.js';
import type { ChatMessage, TokenUsage } from '../types.js';
import { getErrorMessage, getTextContent } from '../types.js';
import { UsageTracker } from '../usage-tracker.js';
import { runCancellable, type ToolExtra } from './call-context.js';

const outputSchema = z.object({
  content: z.string(),
  reasoning_content: z.string().optional(),
  model: z.string(),
  usage: z.object({
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    total_tokens: z.number(),
    prompt_cache_hit_tokens: z.number().optional(),
    prompt_cache_miss_tokens: z.number().optional(),
  }),
  // Self-contained per-invocation usage + cost summary — everything a
  // consumer needs for cost accounting in one object, without reassembling
  // scattered siblings or scraping the human-readable text. Tokens and
  // cost aggregate across any repair attempts; top-level `usage` reflects
  // the final API response only.
  request: z.object({
    model: z.string(),
    wire_model: z.string(),
    thinking: z.boolean(),
    temperature: z.number().optional(),
    fallback_used: z.boolean(),
    finish_reason: z.string(),
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    total_tokens: z.number(),
    cache_hit_tokens: z.number(),
    cache_miss_tokens: z.number(),
    cost_usd: z.number(),
    // Billing tier cost_usd was priced at (DeepSeek bills peak hours at 2x)
    pricing_tier: z.enum(['peak', 'off-peak']).optional(),
  }),
  // Present only when a model fallback fired: surfaces the silent
  // switch so a caller can flag or discard the response.
  fallback: z
    .object({
      originalModel: z.string(),
      fallbackModel: z.string(),
      reason: z.string(),
    })
    .optional(),
  // Raw effective request the client actually sent (audit).
  effective: z
    .object({
      model: z.string(),
      thinking: z.boolean(),
      temperature: z.number().optional(),
    })
    .optional(),
  finish_reason: z.string(),
  // Set only when json_mode was requested but the content could not be
  // recovered as valid JSON; carries the JSON.parse error message.
  json_parse_error: z.string().optional(),
  // Present only when response_schema was supplied: whether the
  // output validated, how many attempts it took, and the last error.
  schema: z
    .object({
      valid: z.boolean(),
      attempts: z.number(),
      error: z.string().optional(),
    })
    .optional(),
  tool_calls: z.array(ToolCallSchema).optional(),
  cost_usd: z.number().optional(),
  routed_from: z.string().optional(),
  session_id: z.string().optional(),
});

/** Checks that need the config, on top of the schema */
function assertAllowed(input: ChatToolInput): void {
  const { maxMessageLength, enableMultimodal } = getConfig();
  for (const { content } of input.messages) {
    if (getTextContent(content ?? '').length > maxMessageLength) {
      throw new Error(`Message content exceeds maximum length of ${maxMessageLength} characters`);
    }
    if (Array.isArray(content) && !enableMultimodal) {
      throw new Error(
        'Multimodal content (image/array) is not enabled. Set ENABLE_MULTIMODAL=true to use multimodal input.'
      );
    }
  }
}

/** Adds up what every attempt of one tool call consumed */
class UsageLedger {
  readonly usage: Required<TokenUsage> = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    prompt_cache_hit_tokens: 0,
    prompt_cache_miss_tokens: 0,
  };
  private readonly costs: CostBreakdown[] = [];

  add({ usage, model }: ChatCompletionResponseWithFallback): void {
    const cost = calculateCost(usage, model);
    this.costs.push(cost);
    // Absent cache fields mean the whole prompt was a miss, as in cost.ts
    const hit = usage.prompt_cache_hit_tokens ?? 0;
    this.usage.prompt_tokens += usage.prompt_tokens;
    this.usage.completion_tokens += usage.completion_tokens;
    this.usage.total_tokens += usage.total_tokens;
    this.usage.prompt_cache_hit_tokens += hit;
    this.usage.prompt_cache_miss_tokens +=
      usage.prompt_cache_miss_tokens ?? usage.prompt_tokens - hit;
    UsageTracker.getInstance().trackRequest(usage, cost.totalCost);
  }

  get cost(): CostBreakdown {
    return sumCosts(this.costs);
  }
}

function schemaLine({ valid, attempts, error }: SchemaReport): string {
  const retries = `${attempts} repair ${attempts === 1 ? 'retry' : 'retries'}`;
  return `**Schema:** ${valid ? 'valid' : 'INVALID'} (${retries})${!valid && error ? `: ${error}` : ''}`;
}

export function registerChatTool(
  server: McpServer,
  client: DeepSeekClient,
  sessionStore: SessionStore
): void {
  server.registerTool(
    CHAT_TOOL.name,
    {
      title: CHAT_TOOL.title,
      description:
        CHAT_TOOL.description +
        'Features: multi-turn sessions (session_id), function calling (tools parameter), thinking mode, ' +
        'JSON output mode, multimodal input (when enabled), automatic cost tracking, and model fallback with circuit breaker resilience.',
      inputSchema: z.object(serverChatToolShape(getConfig().defaultModel)),
      outputSchema,
      annotations: COMPLETION_ANNOTATIONS,
    },
    async (rawInput: unknown, extra?: ToolExtra) => {
      try {
        const input = ChatInputWithToolsSchema.parse(rawInput);
        assertAllowed(input);
        // Fails on a bad schema before the API call is paid for
        if (input.response_schema) prepareSchema(input.response_schema);
        return await runCancellable(extra, (options) => {
          const answer = () => handleChat(input, client, sessionStore, options);
          return input.session_id
            ? sessionStore.takeTurn(input.session_id, answer, options.signal)
            : answer();
        });
      } catch (error: unknown) {
        console.error('[DeepSeek MCP] Error:', getErrorMessage(error));
        return {
          content: [{ type: 'text' as const, text: `Error: ${getErrorMessage(error)}` }],
          isError: true,
        };
      }
    }
  );
}

async function handleChat(
  input: ChatToolInput,
  client: DeepSeekClient,
  sessionStore: SessionStore,
  options: CallOptions
) {
  const { session_id: sessionId, response_schema: schema } = input;
  // response_schema implies JSON output
  const wantJson = input.json_mode === true || schema !== undefined;

  const newMessages: ChatMessage[] = input.messages.map((message) => ({
    ...message,
    content: message.content ?? '',
  }));
  const history = sessionId ? sessionStore.getMessages(sessionId) : [];
  const messages = continueHistory(history, newMessages);

  if (wantJson && !messages.some((m) => /json/i.test(getTextContent(m.content)))) {
    console.error(
      '[DeepSeek MCP] Warning: JSON output requested but no "json" word found in messages. Results may be unreliable.'
    );
  }
  console.error(
    `[DeepSeek MCP] Request: model=${input.model}, messages=${messages.length}` +
      (input.tools ? `, tools=${input.tools.length}` : '') +
      (input.thinking ? `, thinking=${input.thinking.type}` : '') +
      (wantJson ? ', json=true' : '') +
      (sessionId ? `, session=${sessionId}` : '')
  );

  const ledger = new UsageLedger();
  const callApi = async (conversation: ChatMessage[]) => {
    const answer = await client.createChatCompletion(
      {
        model: input.model,
        messages: conversation,
        temperature: input.temperature,
        max_tokens: input.max_tokens,
        tools: input.tools,
        tool_choice: input.tool_choice,
        thinking: input.thinking,
        reasoning_effort: input.reasoning_effort,
        response_format: wantJson ? { type: 'json_object' } : undefined,
      },
      options
    );
    ledger.add(answer);
    console.error(
      `[DeepSeek MCP] Response: tokens=${answer.usage.total_tokens}, finish_reason=${answer.finish_reason}` +
        (answer.tool_calls ? `, tool_calls=${answer.tool_calls.length}` : '')
    );
    return answer;
  };

  const first = await callApi(messages);
  const output: JsonOutput = wantJson
    ? await resolveJsonOutput({
        first,
        messages,
        schema,
        maxRetries: getConfig().responseSchemaMaxRetries,
        callAgain: callApi,
        signal: options.signal,
      })
    : { response: first, content: first.content };
  const { response, content } = output;
  const cost = ledger.cost;
  const costUsd = parseFloat(cost.totalCost.toFixed(6));

  const session = sessionId
    ? sessionStore.recordTurn(
        sessionId,
        [
          ...newMessages,
          {
            role: 'assistant',
            content,
            ...(response.tool_calls ? { tool_calls: response.tool_calls } : {}),
            ...(response.reasoning_content
              ? { reasoning_content: response.reasoning_content }
              : {}),
          },
        ],
        cost.totalCost
      )
    : undefined;

  const isReasoner = input.model === 'deepseek-reasoner';
  let text = formatAnswer({ ...response, content }) + formatFinishNotice(response.finish_reason);
  if (getConfig().showCostInfo) {
    const extra: string[] = [];
    if (response.tool_calls) extra.push(`**Tool Calls:** ${response.tool_calls.length}`);
    if (output.schema) extra.push(schemaLine(output.schema));
    if (session) {
      extra.push(
        `**Session:** ${session.id} (${session.messages.length} messages, ${session.requestCount} requests, $${session.totalCost.toFixed(4)} total)`
      );
    }
    text += formatRequestInfo({
      usage: ledger.usage,
      model: response.model,
      cost,
      routed: isReasoner
        ? `deepseek-reasoner -> ${response.effective?.model ?? response.model} + thinking`
        : undefined,
      fallback: response.fallback,
      extra,
    });
  }

  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: {
      ...response,
      content,
      // Audit fields expose exactly what answered, so a caller can detect a
      // silent fallback or a thinking-mode mismatch.
      request: {
        model: response.model,
        wire_model: response.effective?.model ?? response.model,
        thinking: response.effective?.thinking ?? false,
        temperature: response.effective?.temperature,
        fallback_used: response.fallback !== undefined,
        finish_reason: response.finish_reason,
        prompt_tokens: ledger.usage.prompt_tokens,
        completion_tokens: ledger.usage.completion_tokens,
        total_tokens: ledger.usage.total_tokens,
        cache_hit_tokens: ledger.usage.prompt_cache_hit_tokens,
        cache_miss_tokens: ledger.usage.prompt_cache_miss_tokens,
        cost_usd: costUsd,
        pricing_tier: cost.tier,
      },
      ...(isReasoner ? { routed_from: input.model } : {}),
      cost_usd: costUsd,
      ...(output.parseError ? { json_parse_error: output.parseError } : {}),
      ...(output.schema ? { schema: output.schema } : {}),
      ...(sessionId ? { session_id: sessionId } : {}),
    },
  };
}
