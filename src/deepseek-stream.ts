/**
 * Collects a DeepSeek chat stream into one response. Runtime-neutral and shared
 * with the Cloudflare Worker.
 */

import type {
  ChatCompletionResponse,
  DeepSeekStreamChunk,
  TokenUsage,
  ToolCall,
} from './types.js';

/** The stream closed before the model said it was done */
export class IncompleteStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncompleteStreamError';
  }
}

export class ChatStreamAccumulator {
  private content = '';
  private reasoning = '';
  private finishReason: string | undefined;
  private usage: TokenUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  private readonly toolCalls = new Map<number, ToolCall>();

  /** @param model reported until the stream names the model that answered */
  constructor(private model: string) {}

  /** Characters received so far, reasoning included */
  get receivedLength(): number {
    return this.content.length + this.reasoning.length;
  }

  push(chunk: DeepSeekStreamChunk): void {
    if (chunk.model) this.model = chunk.model;
    // Usage comes with the last content chunk on DeepSeek, but in a chunk of
    // its own with no choices on other OpenAI-compatible backends.
    if (chunk.usage) this.usage = pickUsage(chunk.usage);

    const choice = chunk.choices?.[0];
    if (!choice) return;
    // On the choice, not on the delta; the last chunk still carries a delta.
    if (choice.finish_reason) this.finishReason = choice.finish_reason;

    const delta = choice.delta;
    if (!delta) return;
    if (delta.content) this.content += delta.content;
    if (delta.reasoning_content) this.reasoning += delta.reasoning_content;
    for (const call of delta.tool_calls ?? []) this.pushToolCall(call);
  }

  private pushToolCall(
    delta: NonNullable<DeepSeekStreamChunk['choices'][number]['delta']['tool_calls']>[number]
  ): void {
    const index = delta.index ?? 0;
    let call = this.toolCalls.get(index);
    if (!call) {
      call = { id: '', type: 'function', function: { name: '', arguments: '' } };
      this.toolCalls.set(index, call);
    }
    if (delta.id) call.id = delta.id;
    if (delta.function?.name) call.function.name += delta.function.name;
    if (delta.function?.arguments) call.function.arguments += delta.function.arguments;
  }

  /** The finished response. Throws when the stream was cut short. */
  finish(): ChatCompletionResponse {
    if (this.finishReason === undefined) {
      throw new IncompleteStreamError(
        this.receivedLength > 0 || this.toolCalls.size > 0
          ? `DeepSeek closed the stream before finishing the answer (${this.receivedLength} characters received)`
          : 'No response from DeepSeek API'
      );
    }

    const toolCalls = [...this.toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => call);

    return {
      content: this.content,
      reasoning_content: this.reasoning || undefined,
      model: this.model,
      usage: this.usage,
      finish_reason: this.finishReason,
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
    };
  }
}

/** Keep the token counts we report, with missing ones read as zero */
export function pickUsage(usage: Partial<TokenUsage> | null | undefined): TokenUsage {
  return {
    prompt_tokens: usage?.prompt_tokens ?? 0,
    completion_tokens: usage?.completion_tokens ?? 0,
    total_tokens: usage?.total_tokens ?? 0,
    prompt_cache_hit_tokens: usage?.prompt_cache_hit_tokens,
    prompt_cache_miss_tokens: usage?.prompt_cache_miss_tokens,
  };
}
