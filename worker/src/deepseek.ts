/**
 * Calls the DeepSeek API with the caller's own key. What is sent and how the
 * stream is put together is shared with the npm server.
 */

import {
  buildChatRequest,
  buildFimRequest,
  resolveChatRoute,
} from '../../src/deepseek-request.js';
import { ChatStreamAccumulator, pickUsage } from '../../src/deepseek-stream.js';
import { withIdleTimeout } from '../../src/idle-timeout.js';
import { toWireModel } from '../../src/models.js';
import type {
  ChatCompletionParams,
  ChatCompletionResponse,
  DeepSeekRawCompletionResponse,
  DeepSeekStreamChunk,
  FimCompletionParams,
  FimCompletionResponse,
} from '../../src/types.js';

const API_URL = 'https://api.deepseek.com';

/** Give up on a connection that has been silent for this long */
const IDLE_TIMEOUT_MS = 60_000;

/** DeepSeek's error text can echo the request, so only its message is passed on */
const MAX_ERROR_LENGTH = 1000;

/** An answer from DeepSeek that is not a completion */
export class DeepSeekError extends Error {
  constructor(
    message: string,
    /** HTTP status, or undefined for an error inside a stream */
    readonly status?: number
  ) {
    super(message);
    this.name = 'DeepSeekError';
  }
}

function errorMessage(body: string): string {
  let message = body;
  try {
    const reported = JSON.parse(body)?.error?.message;
    if (typeof reported === 'string') message = reported;
  } catch {
    // Not JSON, e.g. a proxy's error page
  }
  return message.slice(0, MAX_ERROR_LENGTH);
}

async function post(apiKey: string, label: string, path: string, body: unknown): Promise<Response> {
  // Wrapped per call: fetch must stay bound to the global scope in Workers
  const fetchWithLimit = withIdleTimeout((input, init) => fetch(input, init), IDLE_TIMEOUT_MS);
  const response = await fetchWithLimit(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new DeepSeekError(
      `${label} Error (${response.status}): ${errorMessage(await response.text())}`,
      response.status
    );
  }
  return response;
}

/** The payload of each `data:` line of a server-sent event stream */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      // The last line may still be growing, unless the stream is over
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function createChatCompletion(
  apiKey: string,
  params: ChatCompletionParams
): Promise<ChatCompletionResponse> {
  const route = resolveChatRoute(params.model, params.thinking);
  const label = 'DeepSeek API';
  const response = await post(apiKey, label, '/chat/completions', buildChatRequest(params, route));
  if (!response.body) throw new DeepSeekError(`No response from ${label}`);

  const answer = new ChatStreamAccumulator(route.model);
  for await (const data of readSseData(response.body)) {
    if (data === '[DONE]') break;
    const chunk = JSON.parse(data) as DeepSeekStreamChunk & { error?: { message?: string } };
    if (chunk.error) {
      throw new DeepSeekError(`${label} Error: ${chunk.error.message ?? 'unknown error'}`);
    }
    answer.push(chunk);
  }
  return answer.finish();
}

export async function createFimCompletion(
  apiKey: string,
  params: FimCompletionParams
): Promise<FimCompletionResponse> {
  const model = toWireModel(params.model);
  const label = 'DeepSeek FIM API';
  const response = await post(apiKey, label, '/beta/completions', buildFimRequest(params, model));
  const answer = (await response.json()) as DeepSeekRawCompletionResponse;
  const choice = answer.choices?.[0];
  if (!choice) throw new DeepSeekError(`No response from ${label}`);
  return {
    text: choice.text || '',
    model: answer.model || model,
    usage: pickUsage(answer.usage),
    finish_reason: choice.finish_reason || 'stop',
  };
}
