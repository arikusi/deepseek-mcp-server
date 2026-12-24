/**
 * The hosted server's tools: the npm server's deepseek_chat and deepseek_fim
 * without what needs state or configuration (sessions, response_schema,
 * fallback, images).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { calculateCost } from '../../src/cost.js';
import { formatAnswer, formatFinishNotice, formatRequestInfo } from '../../src/format.js';
import { isLegacyModel } from '../../src/models.js';
import { chatToolShape, fimToolShape } from '../../src/schemas.js';
import {
  CHAT_TOOL,
  COMPLETION_ANNOTATIONS,
  FIM_TOOL,
  MAX_TOOL_INPUT_ELEMENTS,
} from '../../src/tool-info.js';
import { version } from '../package.json';
import { createChatCompletion, createFimCompletion, DeepSeekError } from './deepseek.js';

const chatShape = chatToolShape();
const fimShape = fimToolShape();
type ChatInput = z.infer<z.ZodObject<typeof chatShape>>;
type FimInput = z.infer<z.ZodObject<typeof fimShape>>;

const chatConfig = {
  title: CHAT_TOOL.title,
  description:
    CHAT_TOOL.description +
    'Features: function calling (tools parameter), thinking mode, JSON output mode and cost tracking. ' +
    'Stateless: send the whole conversation in messages.',
  annotations: COMPLETION_ANNOTATIONS,
};
const fimConfig = {
  title: FIM_TOOL.title,
  description: `${FIM_TOOL.description}Includes cost tracking.`,
  annotations: COMPLETION_ANNOTATIONS,
};

/** Tool listing for the server card, in the form tools/list has it */
export function describeTools() {
  const describe = (name: string, config: typeof chatConfig | typeof fimConfig, shape: z.ZodRawShape) => ({
    name,
    ...config,
    inputSchema: z.toJSONSchema(z.object(shape), { io: 'input' }),
  });
  return [
    describe(CHAT_TOOL.name, chatConfig, chatShape),
    describe(FIM_TOOL.name, fimConfig, fimShape),
  ];
}

interface CallLog {
  model: string;
  finish_reason?: string;
}

/**
 * Run a tool, turning exceptions into tool errors. Logs what an operator needs
 * to see that something is wrong, and nothing the caller sent or received.
 */
async function runTool(
  tool: string,
  log: CallLog,
  run: () => Promise<CallToolResult>
): Promise<CallToolResult> {
  const startedAt = Date.now();
  let outcome: Record<string, unknown> = { ok: true };
  try {
    return await run();
  } catch (error: unknown) {
    outcome = {
      ok: false,
      error: error instanceof Error ? error.name : 'unknown',
      status: error instanceof DeepSeekError ? error.status : undefined,
    };
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
  } finally {
    console.log({ tool, ...log, ...outcome, ms: Date.now() - startedAt });
  }
}

async function chat(apiKey: string, input: ChatInput, log: CallLog): Promise<CallToolResult> {
  const answer = await createChatCompletion(apiKey, {
    model: input.model,
    messages: input.messages.map((message) => ({ ...message, content: message.content ?? '' })),
    temperature: input.temperature,
    max_tokens: input.max_tokens,
    tools: input.tools,
    tool_choice: input.tool_choice,
    thinking: input.thinking,
    reasoning_effort: input.reasoning_effort,
    response_format: input.json_mode ? { type: 'json_object' } : undefined,
  });
  log.finish_reason = answer.finish_reason;

  const cost = calculateCost(answer.usage, answer.model);
  const isReasoner = input.model === 'deepseek-reasoner';
  const text =
    formatAnswer(answer) +
    formatFinishNotice(answer.finish_reason) +
    formatRequestInfo({
      usage: answer.usage,
      model: answer.model,
      cost,
      routed: isReasoner ? 'deepseek-reasoner -> deepseek-flash + thinking' : undefined,
    });

  return {
    content: [{ type: 'text', text }],
    structuredContent: {
      ...answer,
      ...(isReasoner ? { routed_from: input.model } : {}),
      cost_usd: parseFloat(cost.totalCost.toFixed(6)),
      pricing_tier: cost.tier,
    },
  };
}

async function fim(apiKey: string, input: FimInput, log: CallLog): Promise<CallToolResult> {
  const answer = await createFimCompletion(apiKey, input);
  log.finish_reason = answer.finish_reason;

  const cost = calculateCost(answer.usage, answer.model);
  const routedFrom = isLegacyModel(input.model) ? input.model : undefined;
  const text =
    answer.text +
    formatFinishNotice(answer.finish_reason) +
    formatRequestInfo({
      usage: answer.usage,
      model: answer.model,
      cost,
      routed: routedFrom && `${routedFrom} -> deepseek-flash`,
    });

  return {
    content: [{ type: 'text', text }],
    structuredContent: {
      ...answer,
      cost_usd: parseFloat(cost.totalCost.toFixed(6)),
      pricing_tier: cost.tier,
      ...(routedFrom ? { routed_from: routedFrom } : {}),
    },
  };
}

export function createMcpServer(apiKey: string): McpServer {
  const server = new McpServer(
    { name: 'deepseek-mcp-server', version },
    // Anyone with any bearer string can reach this server, so this is what stops
    // one request from exhausting the isolate's memory (GHSA-46jr-4wx8-v453).
    { maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS }
  );

  server.registerTool(CHAT_TOOL.name, { ...chatConfig, inputSchema: chatShape }, (input) => {
    const log: CallLog = { model: input.model };
    return runTool(CHAT_TOOL.name, log, () => chat(apiKey, input, log));
  });
  server.registerTool(FIM_TOOL.name, { ...fimConfig, inputSchema: fimShape }, (input) => {
    const log: CallLog = { model: input.model };
    return runTool(FIM_TOOL.name, log, () => fim(apiKey, input, log));
  });

  return server;
}
