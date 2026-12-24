/**
 * Human-readable tool output. Runtime-neutral and shared with the Cloudflare
 * Worker.
 */

import { formatCost, type CostBreakdown } from './cost.js';
import type { FallbackInfo, TokenUsage, ToolCall } from './types.js';

/** The answer itself: reasoning, then content, then any function calls */
export function formatAnswer(answer: {
  content: string;
  reasoning_content?: string;
  tool_calls?: ToolCall[];
}): string {
  let text = '';
  if (answer.reasoning_content) {
    text += `<thinking>\n${answer.reasoning_content}\n</thinking>\n\n`;
  }
  text += answer.content;

  if (answer.tool_calls?.length) {
    text += '\n\n**Function Calls:**\n';
    for (const call of answer.tool_calls) {
      text += `\`${call.function.name}\`\n`;
      text += `- Call ID: ${call.id}\n`;
      text += `- Arguments: ${call.function.arguments}\n\n`;
    }
  }
  return text;
}

/**
 * A warning when the answer is not complete, empty string when it is. Without
 * it a cut-off answer reads like a finished one.
 */
export function formatFinishNotice(finishReason: string): string {
  switch (finishReason) {
    case 'stop':
    case 'tool_calls':
      return '';
    case 'length':
      return '\n\n**Note:** the answer was cut off at the token limit (finish_reason: length). Raise max_tokens to get the rest.';
    case 'content_filter':
      return '\n\n**Note:** DeepSeek withheld part or all of the answer (finish_reason: content_filter).';
    default:
      return `\n\n**Note:** the answer may be incomplete (finish_reason: ${finishReason}).`;
  }
}

/** The "Request Information" footer */
export function formatRequestInfo(info: {
  usage: TokenUsage;
  model: string;
  cost: CostBreakdown;
  routed?: string;
  fallback?: FallbackInfo;
  extra?: string[];
}): string {
  const { usage, fallback } = info;
  const lines = [
    `**Tokens:** ${usage.total_tokens} (${usage.prompt_tokens} prompt + ${usage.completion_tokens} completion)`,
    `**Model:** ${info.model}`,
    `**Cost:** ${formatCost(info.cost)}`,
  ];
  if (info.routed) lines.push(`**Routed:** ${info.routed}`);
  if (fallback) {
    lines.push(
      `**Fallback:** ${fallback.originalModel} -> ${fallback.fallbackModel} (${fallback.reason})`
    );
  }
  lines.push(...(info.extra ?? []));
  return `\n---\n**Request Information:**\n${lines.map((line) => `- ${line}`).join('\n')}`;
}
