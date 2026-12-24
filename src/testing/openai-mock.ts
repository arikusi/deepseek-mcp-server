/**
 * Stand-in for the `openai` package in tests. The error classes stay real, so
 * tests fail the same way production does.
 */

import { APIError } from 'openai';

type Create = (body: any, options?: { signal?: AbortSignal }) => unknown;

/** Yield the chunks one by one, like a DeepSeek stream */
export function streamOf(...chunks: unknown[]): AsyncIterable<unknown> {
  return {
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
}

/** Lets a test describe a whole answer; the client receives it as a stream */
function toStream(answer: any): AsyncIterable<unknown> {
  if (!answer || Symbol.asyncIterator in answer) return answer;
  return streamOf({
    model: answer.model,
    usage: answer.usage,
    choices: (answer.choices ?? []).map((choice: any) => ({
      finish_reason: choice.finish_reason,
      delta: {
        ...choice.message,
        tool_calls: choice.message?.tool_calls?.map((call: any, index: number) => ({
          index,
          ...call,
        })),
      },
    })),
  });
}

/** Factory result for vi.mock('openai', ...) */
export function mockOpenAI(original: object, create: { chat?: Create; fim?: Create }) {
  return {
    ...original,
    default: class MockOpenAI {
      chat = {
        completions: {
          create: async (body: any, options?: { signal?: AbortSignal }) =>
            toStream(await create.chat?.(body, options)),
        },
      };
      completions = {
        create: async (body: any, options?: { signal?: AbortSignal }) =>
          create.fim?.(body, options),
      };
    },
  };
}

/** The error the SDK throws for an HTTP error status */
export function httpError(status: number, message: string): Error {
  return APIError.generate(status, { error: { message } }, message, new Headers());
}
