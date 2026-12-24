/**
 * Turns tool input into DeepSeek API request bodies. Runtime-neutral and shared
 * with the Cloudflare Worker, so both servers put the same thing on the wire.
 */

import { toWireModel, type DeepSeekModel, type WireModel } from './models.js';
import type { ChatCompletionParams, ChatMessage, FimCompletionParams } from './types.js';

/** What a requested model name and thinking flag resolve to */
export interface ChatRoute {
  model: WireModel;
  thinking: boolean;
}

/**
 * The API turns thinking on by default; this server keeps it off unless asked,
 * because most calls want a fast answer. deepseek-reasoner is the legacy name
 * for "always think".
 */
export function resolveChatRoute(
  model: DeepSeekModel,
  thinking?: ChatCompletionParams['thinking']
): ChatRoute {
  return {
    model: toWireModel(model),
    thinking: model === 'deepseek-reasoner' || thinking?.type === 'enabled',
  };
}

/** Sampling temperature that takes effect, undefined while thinking ignores it */
export function effectiveTemperature(
  route: ChatRoute,
  temperature?: number
): number | undefined {
  return route.thinking ? undefined : temperature ?? 1.0;
}

/**
 * DeepSeek wants the reasoning of earlier turns back when the request carries
 * tools, and ignores it otherwise, so it is only sent when it counts.
 */
function toWireMessages(messages: ChatMessage[], withReasoning: boolean) {
  if (withReasoning) return messages;
  return messages.map(({ reasoning_content: _dropped, ...message }) => message);
}

/**
 * Body for POST /chat/completions. Always streaming: a long answer keeps
 * producing bytes, so it cannot be mistaken for a dead connection and retried.
 */
export function buildChatRequest(
  params: ChatCompletionParams,
  route: ChatRoute
): Record<string, unknown> {
  const hasTools = Boolean(params.tools?.length);
  const body: Record<string, unknown> = {
    model: route.model,
    messages: toWireMessages(params.messages, hasTools),
    stream: true,
    stream_options: { include_usage: true },
    // Always explicit, because the API default is enabled
    thinking: { type: route.thinking ? 'enabled' : 'disabled' },
  };

  if (params.max_tokens !== undefined) body.max_tokens = params.max_tokens;
  if (route.thinking) {
    if (params.reasoning_effort) body.reasoning_effort = params.reasoning_effort;
  } else {
    body.temperature = effectiveTemperature(route, params.temperature);
  }
  if (params.response_format) body.response_format = params.response_format;
  if (hasTools) body.tools = params.tools;
  if (params.tool_choice !== undefined) body.tool_choice = params.tool_choice;

  return body;
}

/** Body for POST /beta/completions (fill-in-the-middle) */
export function buildFimRequest(
  params: FimCompletionParams,
  model: WireModel
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    prompt: params.prompt,
    stream: false,
  };
  if (params.suffix !== undefined) body.suffix = params.suffix;
  if (params.max_tokens !== undefined) body.max_tokens = params.max_tokens;
  if (params.temperature !== undefined) body.temperature = params.temperature;
  if (params.stop !== undefined) body.stop = params.stop;
  return body;
}
