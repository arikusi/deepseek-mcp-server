/**
 * What a tool handler gets from the MCP request around it: the cancellation
 * signal, and a way to tell the client that a long call is still alive.
 */

import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import type { CallOptions } from '../deepseek-client.js';

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/** Well under the 60 s after which MCP clients give up on a silent call */
const PROGRESS_INTERVAL_MS = 10_000;

/**
 * Run a call with the request's signal, sending progress notifications while it
 * lasts when the client asked for them.
 */
export async function runCancellable<T>(
  extra: ToolExtra | undefined,
  run: (options: CallOptions) => Promise<T>
): Promise<T> {
  const progressToken = extra?._meta?.progressToken;
  if (!extra || progressToken === undefined) return run({ signal: extra?.signal });

  let received = 0;
  const startedAt = Date.now();
  const timer = setInterval(() => {
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    extra
      .sendNotification({
        method: 'notifications/progress',
        params: {
          progressToken,
          progress: seconds,
          message:
            received > 0
              ? `DeepSeek is answering: ${received} characters after ${seconds}s`
              : `Waiting for DeepSeek: ${seconds}s`,
        },
      })
      .catch(() => {}); // The client is gone; the signal takes care of that
  }, PROGRESS_INTERVAL_MS);

  try {
    return await run({
      signal: extra.signal,
      onProgress: (chars) => {
        received = chars;
      },
    });
  } finally {
    clearInterval(timer);
  }
}
