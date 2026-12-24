/**
 * JSON output for deepseek_chat: recovers the JSON from the answer, checks it
 * against response_schema, and asks the model to repair it when it doesn't fit.
 */

import type { ChatCompletionResponseWithFallback } from './deepseek-client.js';
import { extractJson } from './json-extract.js';
import { InvalidSchemaError, validateAgainstSchema } from './schema-validate.js';
import { getErrorMessage, type ChatMessage } from './types.js';

export interface SchemaReport {
  valid: boolean;
  /** Repair retries used */
  attempts: number;
  error?: string;
}

export interface JsonOutput {
  /** The answer the content was taken from */
  response: ChatCompletionResponseWithFallback;
  content: string;
  /** Set when no JSON could be recovered */
  parseError?: string;
  /** Set when a schema was supplied */
  schema?: SchemaReport;
}

/** One answer, judged */
function inspect(
  response: ChatCompletionResponseWithFallback,
  schema: Record<string, unknown> | undefined,
  attempts: number
): JsonOutput {
  const extracted = extractJson(response.content);
  if (!extracted.ok) {
    return {
      response,
      content: response.content,
      parseError: extracted.error,
      ...(schema ? { schema: { valid: false, attempts, error: extracted.error } } : {}),
    };
  }
  if (!schema) return { response, content: extracted.text };

  const { valid, error } = validateAgainstSchema(extracted.value, schema);
  return {
    response,
    content: extracted.text,
    schema: { valid, attempts, ...(valid ? {} : { error }) },
  };
}

/**
 * Work the first answer into valid JSON. Without a schema this is purely local
 * and never calls the API again.
 */
export async function resolveJsonOutput(options: {
  first: ChatCompletionResponseWithFallback;
  messages: ChatMessage[];
  schema?: Record<string, unknown>;
  maxRetries: number;
  callAgain: (messages: ChatMessage[]) => Promise<ChatCompletionResponseWithFallback>;
  signal?: AbortSignal;
}): Promise<JsonOutput> {
  const { first, schema, maxRetries, callAgain, signal } = options;

  // A function call is an answer of its own, there is no JSON to judge yet
  if (first.tool_calls?.length) return { response: first, content: first.content };

  let messages = options.messages;
  let output = inspect(first, schema, 0);

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (!output.schema || output.schema.valid) break;
    // Cut off at the token limit: the same request would be cut off again
    if (output.response.finish_reason === 'length') break;

    const problem = output.schema.error ?? 'invalid output';
    console.error(`[DeepSeek MCP] response_schema: attempt ${attempt} repair (${problem})`);
    messages = [
      ...messages,
      {
        role: 'assistant',
        content: output.response.content,
        // DeepSeek asks for it back when the request carries tools
        ...(output.response.reasoning_content
          ? { reasoning_content: output.response.reasoning_content }
          : {}),
      },
      {
        role: 'user',
        content: `Your previous response was invalid: ${problem}. Return ONLY a corrected JSON object that satisfies the required schema, with no extra text.`,
      },
    ];

    try {
      output = inspect(await callAgain(messages), schema, attempt);
    } catch (error: unknown) {
      if (signal?.aborted || error instanceof InvalidSchemaError) throw error;
      // The earlier answer is paid for, so hand it over instead of an error
      return {
        ...output,
        schema: {
          valid: false,
          attempts: attempt,
          error: `${problem} (repair request failed: ${getErrorMessage(error)})`,
        },
      };
    }
  }

  return output;
}
