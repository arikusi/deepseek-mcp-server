/**
 * A stand-in for api.deepseek.com on a real socket. Tests that use it run the
 * real OpenAI SDK, so request bodies, streaming and cancellation are the ones
 * production sees.
 */

import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  path: string;
  authorization?: string;
  body: any;
  /** Resolves when the caller hangs up before the answer is finished */
  aborted: Promise<void>;
}

export type Reply = (res: ServerResponse, request: RecordedRequest) => void | Promise<void>;

const USAGE = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };

export const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;

export function startStream(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
}

export const chunk = (delta: object, finish_reason: string | null = null) => ({
  model: 'deepseek-flash',
  choices: [{ index: 0, delta, finish_reason }],
  usage: finish_reason ? USAGE : null,
});

/** A whole streamed answer */
export function answer(
  message: string | { content?: string; reasoning_content?: string; tool_calls?: any[] },
  finishReason = 'stop'
): Reply {
  const delta = typeof message === 'string' ? { content: message } : message;
  return (res, { body }) => {
    startStream(res);
    res.write(sse({ ...chunk({ role: 'assistant', ...delta }), model: body.model }));
    res.write(sse({ ...chunk({}, finishReason), model: body.model }));
    res.end('data: [DONE]\n\n');
  };
}

export function toolCall(name: string, args: object, id = 'call_1') {
  return { index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

export function failure(status: number, message = 'nope'): Reply {
  return (res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };
}

export function fimAnswer(text: string): Reply {
  return (res, { body }) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({ model: body.model, choices: [{ text, finish_reason: 'stop' }], usage: USAGE })
    );
  };
}

export class FakeDeepSeek {
  readonly requests: RecordedRequest[] = [];
  private replies: Reply[] = [];
  private readonly server = createServer((req, res) => void this.handle(req, res));

  async start(): Promise<string> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Queue answers. A request that finds the queue empty gets a 500. */
  reply(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  reset(): void {
    this.requests.length = 0;
    this.replies = [];
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let text = '';
    for await (const part of req) text += part;
    const request: RecordedRequest = {
      path: req.url ?? '',
      authorization: req.headers.authorization,
      body: JSON.parse(text),
      aborted: new Promise((resolve) =>
        res.once('close', () => {
          if (!res.writableFinished) resolve();
        })
      ),
    };
    this.requests.push(request);
    await (this.replies.shift() ?? failure(500, 'no reply queued'))(res, request);
  }
}
