/**
 * The worker from the MCP client's side: a real MCP client calls its fetch
 * handler, and only the request to DeepSeek is faked.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from './index.js';
import { readSseData } from './deepseek.js';
import { version } from '../package.json';

const URL_BASE = 'https://worker.test';
const upstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  upstream.mockReset();
  vi.stubGlobal('fetch', upstream);
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const USAGE = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const chunk = (delta: object, finish_reason: string | null = null) => ({
  model: 'deepseek-flash',
  choices: [{ index: 0, delta, finish_reason }],
  usage: finish_reason ? USAGE : null,
});

/** A stream delivered in the given pieces, whatever lines they cut through */
function stream(...pieces: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  );
}
const answer = (content: string) =>
  stream(sse(chunk({ content })) + sse(chunk({}, 'stop')) + 'data: [DONE]\n\n');

async function connect(): Promise<Client> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${URL_BASE}/mcp`), {
      requestInit: { headers: { authorization: 'Bearer sk-caller' } },
      fetch: (url, init) => worker.fetch(new Request(url, init)),
    })
  );
  return client;
}
async function call(name: string, args: Record<string, unknown>) {
  const result: any = await (await connect()).callTool({ name, arguments: args });
  return { ...result, text: result.content[0].text as string, data: result.structuredContent };
}
const chat = (args: Record<string, unknown> = {}) =>
  call('deepseek_chat', { messages: [{ role: 'user', content: 'hi' }], ...args });
const sentBody = (n = 0) => JSON.parse(upstream.mock.calls[n][1].body as string);

describe('chat', () => {
  it('answers with the key of the caller', async () => {
    upstream.mockResolvedValue(answer('Hello!'));
    const result = await chat();
    expect(result.data).toMatchObject({ content: 'Hello!', finish_reason: 'stop', usage: USAGE });
    expect(result.data.cost_usd).toBeGreaterThan(0);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk-caller' });
    expect(sentBody()).toMatchObject({ stream: true, thinking: { type: 'disabled' } });
  });

  it('passes the second round of function calling on whole', async () => {
    upstream.mockResolvedValue(answer('Sunny'));
    const tools = [{ type: 'function', function: { name: 'f', strict: true } }];
    const tool_calls = [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }];
    await chat({
      tools,
      messages: [
        { role: 'user', content: 'Weather?' },
        { role: 'assistant', content: null, reasoning_content: 'hm', tool_calls },
        { role: 'tool', content: '21C', tool_call_id: 'c1' },
      ],
    });
    expect(sentBody().messages[1]).toEqual({
      role: 'assistant',
      content: '',
      reasoning_content: 'hm',
      tool_calls,
    });
    expect(sentBody().tools).toEqual(tools);
  });

  it('puts together a stream that is cut in awkward places', async () => {
    const text =
      ': keep-alive\r\n\r\n' +
      `data:${JSON.stringify(chunk({ content: 'Günay' }))}\r\n\r\n` +
      sse(chunk({ tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: '{"a"' } }] })) +
      sse(chunk({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] })) +
      // No newline at the end: this line used to get lost, usage and all
      sse(chunk({ content: 'dın' }, 'tool_calls')).trimEnd();
    const bytes = new TextEncoder().encode(text);
    const oneByOne = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    upstream.mockResolvedValue(new Response(oneByOne));
    const { data } = await chat();
    expect(data).toMatchObject({ content: 'Günaydın', finish_reason: 'tool_calls', usage: USAGE });
    expect(data.tool_calls[0].function).toEqual({ name: 'f', arguments: '{"a":1}' });
  });

  it.each([
    ['an error event', sse(chunk({ content: 'half' })) + sse({ error: { message: 'engine died' } })],
    ['an early end', sse(chunk({ content: 'half' }))],
    ['nothing', ''],
  ])('reports a stream with %s as an error', async (_name, body) => {
    upstream.mockResolvedValue(stream(body));
    expect((await chat()).isError).toBe(true);
  });

  it('bills a fully cached prompt as cached', async () => {
    const usage = { ...USAGE, prompt_cache_hit_tokens: 100, prompt_cache_miss_tokens: 0 };
    upstream.mockResolvedValue(stream(sse({ ...chunk({ content: 'x' }, 'stop'), usage })));
    const cached = (await chat()).data.cost_usd;
    upstream.mockResolvedValue(answer('x'));
    expect(cached).toBeLessThan((await chat()).data.cost_usd);
  });

  it('passes on what DeepSeek said was wrong', async () => {
    upstream.mockResolvedValue(
      Response.json({ error: { message: 'Insufficient Balance' } }, { status: 402 })
    );
    const result = await chat();
    expect(result.isError).toBe(true);
    expect(result.text).toBe('Error: DeepSeek API Error (402): Insufficient Balance');
  });

  it('copes with an error in an unexpected shape', async () => {
    const body = { error: { message: { code: 'odd' } } };
    upstream.mockResolvedValueOnce(Response.json(body, { status: 400 }));
    expect((await chat()).text).toContain('odd');
  });

  it('takes text only', async () => {
    const content = [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }];
    expect((await chat({ messages: [{ role: 'user', content }] })).isError).toBe(true);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('FIM', () => {
  it('fills in the middle over the Beta endpoint', async () => {
    upstream.mockResolvedValue(
      Response.json({ model: 'deepseek-flash', choices: [{ text: 'a + b', finish_reason: 'stop' }], usage: USAGE })
    );
    const result = await call('deepseek_fim', { prompt: 'return ', model: 'deepseek-chat' });
    expect(result.data).toMatchObject({ text: 'a + b', routed_from: 'deepseek-chat' });
    expect(upstream.mock.calls[0][0]).toBe('https://api.deepseek.com/beta/completions');
    expect(sentBody().model).toBe('deepseek-flash');
  });

  it('does not report an empty reply as a completion', async () => {
    upstream.mockResolvedValue(Response.json({ choices: [] }));
    expect((await call('deepseek_fim', { prompt: 'x' })).isError).toBe(true);
  });
});

describe('logging', () => {
  it('writes the outcome of a call and nothing of its content', async () => {
    upstream.mockResolvedValueOnce(answer('secret answer'));
    upstream.mockResolvedValueOnce(
      Response.json({ error: { message: 'bad key sk-caller' } }, { status: 401 })
    );
    const messages = [{ role: 'user', content: 'secret question' }];
    await chat({ messages });
    await chat({ messages });
    expect(log.mock.calls.map(([line]: any) => line)).toMatchObject([
      { tool: 'deepseek_chat', model: 'deepseek-flash', ok: true, finish_reason: 'stop' },
      { tool: 'deepseek_chat', ok: false, error: 'DeepSeekError', status: 401 },
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|sk-caller/);
  });
});

describe('HTTP', () => {
  const request = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(`${URL_BASE}${path}`, init));

  it('wants POST and a bearer token on /mcp', async () => {
    expect((await request('/mcp')).status).toBe(405);
    expect((await request('/mcp', { method: 'POST' })).status).toBe(401);
    const basic = { method: 'POST', headers: { authorization: 'Basic abc' } };
    expect((await request('/mcp', basic)).status).toBe(401);
    const large = {
      method: 'POST',
      headers: {
        authorization: 'Bearer k',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'content-length': '9000000',
      },
      body: 'x',
    };
    expect((await request('/mcp', large)).status).toBe(413);
  });

  it('lets browsers send every header an MCP client needs', async () => {
    const res = await request('/mcp', { method: 'OPTIONS' });
    const allowed = res.headers.get('access-control-allow-headers')!.toLowerCase();
    for (const header of ['authorization', 'content-type', 'mcp-protocol-version']) {
      expect(allowed).toContain(header);
    }
    expect((await request('/nope')).headers.get('access-control-allow-origin')).toBe('*');
  });

  it('reports its version, and lists the same tools in the card as over MCP', async () => {
    expect(await (await request('/health')).json()).toMatchObject({ status: 'ok', version });
    const card: any = await (await request('/.well-known/mcp/server-card.json')).json();
    const { tools } = await (await connect()).listTools();
    expect(card.version).toBe(version);
    expect(card.tools.map((t: any) => t.name)).toEqual(tools.map((t) => t.name));
    card.tools.forEach((tool: any, i: number) => {
      expect(tool.description).toBe(tools[i].description);
      expect(Object.keys(tool.inputSchema.properties)).toEqual(
        Object.keys(tools[i].inputSchema.properties!)
      );
    });
  });
});

it('readSseData hangs up when its reader stops early', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('data: a\ndata: b\n')),
    cancel,
  });
  for await (const data of readSseData(body)) {
    expect(data).toBe('a');
    break;
  }
  expect(cancel).toHaveBeenCalled();
});
