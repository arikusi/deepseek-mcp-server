/**
 * The whole server from the MCP client's side: a real MCP client, the real
 * server and the real OpenAI SDK, talking to a fake DeepSeek over HTTP.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from './app.js';
import { loadConfig, resetConfig } from './config.js';
import { DeepSeekClient } from './deepseek-client.js';
import { SessionStore } from './session.js';
import {
  answer,
  chunk,
  failure,
  FakeDeepSeek,
  fimAnswer,
  sse,
  startStream,
  toolCall,
} from './testing/fake-deepseek.js';

const api = new FakeDeepSeek();
let baseUrl: string;
let client: Client;
let store: SessionStore;

async function connect(env: Record<string, string> = {}): Promise<void> {
  vi.stubEnv('DEEPSEEK_API_KEY', 'sk-test');
  vi.stubEnv('DEEPSEEK_BASE_URL', baseUrl);
  vi.stubEnv('MAX_RETRIES', '0');
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  resetConfig();
  loadConfig();
  store = new SessionStore();
  client = new Client({ name: 'test', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAppServer(new DeepSeekClient(), store).connect(serverSide);
  await client.connect(clientSide);
  // Lets the SDK check every result against the tool's outputSchema
  await client.listTools();
}

async function call(name: string, args: Record<string, unknown>, options?: object) {
  const result: any = await client.callTool({ name, arguments: args }, undefined, options);
  return { ...result, text: result.content[0].text as string, data: result.structuredContent };
}
const chat = (args: Record<string, unknown>, options?: object) =>
  call('deepseek_chat', { messages: [{ role: 'user', content: 'hi' }], ...args }, options);

beforeAll(async () => {
  baseUrl = await api.start();
});
afterAll(() => api.stop());
beforeEach(() => {
  api.reset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await client.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetConfig();
});

const WEATHER_TOOL = {
  type: 'function',
  function: { name: 'get_weather', parameters: { type: 'object' }, strict: true },
};

describe('function calling', () => {
  it('passes a full round trip through when the client keeps the history', async () => {
    await connect();
    const assistant = {
      role: 'assistant',
      content: null,
      reasoning_content: 'I should look it up',
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'get_weather', arguments: '{}' } },
      ],
    };
    api.reply(answer('Sunny'));
    const result = await chat({
      tools: [WEATHER_TOOL],
      messages: [
        { role: 'user', content: 'Weather?' },
        assistant,
        { role: 'tool', content: '21C', tool_call_id: 'c1' },
      ],
    });

    expect(result.text).toContain('Sunny');
    const { body } = api.requests[0];
    expect(body.messages[1].tool_calls).toEqual(assistant.tool_calls);
    expect(body.messages[1].reasoning_content).toBe('I should look it up');
    expect(body.messages[2]).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
    expect(body.tools).toEqual([WEATHER_TOOL]);
  });

  it('remembers the call when the history lives in a session', async () => {
    await connect();
    api.reply(
      answer(
        { reasoning_content: 'look it up', tool_calls: [toolCall('get_weather', { city: 'Oulu' })] },
        'tool_calls'
      ),
      answer('Snow')
    );
    const first = await chat({ session_id: 's', tools: [WEATHER_TOOL], thinking: { type: 'enabled' } });
    expect(first.data.tool_calls).toHaveLength(1);

    await chat({
      session_id: 's',
      tools: [WEATHER_TOOL],
      messages: [{ role: 'tool', content: '-20C', tool_call_id: 'call_1' }],
    });
    const sent = api.requests[1].body.messages;
    expect(sent.map((m: any) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(sent[1].tool_calls[0]).toMatchObject({ id: 'call_1', type: 'function' });
    expect(sent[1].reasoning_content).toBe('look it up');
    expect(store.getMessages('s')).toHaveLength(4);
  });

  it('does not treat a function call as failed JSON', async () => {
    await connect();
    api.reply(answer({ tool_calls: [toolCall('get_weather', {})] }, 'tool_calls'));
    const result = await chat({ tools: [WEATHER_TOOL], response_schema: { type: 'object' } });
    expect(api.requests).toHaveLength(1);
    expect(result.data.json_parse_error).toBeUndefined();
    expect(result.data.schema).toBeUndefined();
  });
});

describe('sessions', () => {
  it('leaves the session untouched when the request fails', async () => {
    await connect();
    api.reply(answer('one'), failure(400, 'bad'), answer('two'));
    await chat({ session_id: 's' });
    expect((await chat({ session_id: 's' })).isError).toBe(true);
    expect(store.getMessages('s')).toHaveLength(2);

    // A failed first request must not leave an empty session behind either
    api.reset();
    api.reply(failure(400, 'bad'));
    await chat({ session_id: 'fresh' });
    expect(store.list().map((s) => s.id)).toEqual(['s']);
  });

  it('takes turns when two calls use one session at once', async () => {
    await connect();
    api.reply(
      async (res, request) => {
        await delay(50);
        await answer({ tool_calls: [toolCall('get_weather', {})] }, 'tool_calls')(res, request);
      },
      answer('second'),
      answer('third')
    );
    const first = chat({ session_id: 's', tools: [WEATHER_TOOL] });
    const second = chat({ session_id: 's', messages: [{ role: 'user', content: 'never mind' }] });
    await Promise.all([first, second]);
    await chat({ session_id: 's' });

    // The second call saw the first, and the function call nobody answered is gone
    const roles = api.requests.map(({ body }) => body.messages.map((x: any) => x.role).join(' '));
    expect(roles).toEqual(['user', 'user user', 'user user assistant user']);
    expect(JSON.stringify(api.requests.map(({ body }) => body.messages))).not.toContain('tool_calls');
  });

  it('goes on with a session after a failed turn, and skips a cancelled one', async () => {
    await connect({ FALLBACK_ENABLED: 'false' });
    const controller = new AbortController();
    api.reply(async (res, request) => {
      await delay(50);
      await failure(400)(res, request);
    }, answer('fine'));
    const failing = chat({ session_id: 's' });
    const cancelled = chat({ session_id: 's' }, { signal: controller.signal });
    const last = chat({ session_id: 's' });
    await delay(10);
    controller.abort();
    await expect(cancelled).rejects.toThrow();
    expect((await failing).isError).toBe(true);
    expect((await last).text).toContain('fine');
    expect(api.requests).toHaveLength(2);
  });

  it('treats an empty session_id as no session', async () => {
    await connect();
    api.reply(answer('ok'));
    expect((await chat({ session_id: '' })).text).toContain('ok');
    expect(store.size).toBe(0);
  });

  it('keeps the system prompt when old messages are dropped', async () => {
    await connect({ MAX_SESSION_MESSAGES: '4' });
    api.reply(...Array.from({ length: 5 }, (_, i) => answer(`a${i}`)));
    await chat({
      session_id: 's',
      messages: [
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'u0' },
      ],
    });
    for (let i = 1; i < 5; i++) {
      await chat({ session_id: 's', messages: [{ role: 'user', content: `u${i}` }] });
    }
    const sent = api.requests[4].body.messages.map((m: any) => m.content);
    expect(sent).toEqual(['Be brief', 'u3', 'a3', 'u4']);
  });
});

describe('failures and fallback', () => {
  it('answers from the other model when DeepSeek is overloaded', async () => {
    await connect();
    api.reply(failure(503, 'overloaded'), answer('from pro'));
    const result = await chat({});
    expect(api.requests.map((r) => r.body.model)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    expect(result.data.fallback).toMatchObject({ fallbackModel: 'deepseek-v4-pro' });
    expect(result.data.request).toMatchObject({ fallback_used: true, wire_model: 'deepseek-v4-pro' });
    expect(result.text).toContain('from pro');
  });

  it('reports a request error once, whatever its text says', async () => {
    await connect({ CIRCUIT_BREAKER_THRESHOLD: '2' });
    // The number used to be enough to trigger a fallback
    api.reply(...Array.from({ length: 4 }, () => failure(400, 'max 502 tokens, timeout 429')));
    for (let i = 0; i < 4; i++) {
      const result = await chat({});
      expect(result.isError).toBe(true);
      expect(result.text).toContain('max 502 tokens');
    }
    // Neither fell back nor opened the breaker
    expect(api.requests).toHaveLength(4);
  });

  it('opens the breaker per model and skips the broken one', async () => {
    await connect({ CIRCUIT_BREAKER_THRESHOLD: '1' });
    api.reply(failure(503), answer('a'), answer('b'));
    await chat({});
    const result = await chat({});
    expect(api.requests.map((r) => r.body.model)).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
      'deepseek-v4-pro',
    ]);
    expect(result.data.fallback).toBeDefined();
  });

  it('does not fall back when that is switched off', async () => {
    await connect({ FALLBACK_ENABLED: 'false' });
    api.reply(failure(503));
    expect((await chat({})).isError).toBe(true);
    expect(api.requests).toHaveLength(1);
  });

  it('never sends an image to the model that cannot see it', async () => {
    await connect({ ENABLE_MULTIMODAL: 'true' });
    api.reply(failure(503));
    const result = await chat({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is this?' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
          ],
        },
      ],
    });
    expect(result.isError).toBe(true);
    expect(api.requests).toHaveLength(1);
  });

  it('retries as often as MAX_RETRIES says', async () => {
    await connect({ MAX_RETRIES: '1', FALLBACK_ENABLED: 'false' });
    api.reply(failure(503), answer('second try'));
    expect((await chat({})).text).toContain('second try');
  });

  it.each([
    ['breaks off', (res: any) => res.end(sse(chunk({ content: 'half an ans' })))],
    ['breaks off after [DONE]', (res: any) => res.end(sse(chunk({ content: 'half' })) + 'data: [DONE]\n\n')],
    ['carries an error', (res: any) => res.end(sse(chunk({ content: 'half' })) + sse({ error: { message: 'engine died' } }))],
  ])('does not pass off a stream that %s as an answer', async (_name, body) => {
    await connect({ FALLBACK_ENABLED: 'false' });
    api.reply((res) => {
      startStream(res);
      body(res);
    });
    const result = await chat({ session_id: 's' });
    expect(result.isError).toBe(true);
    expect(store.size).toBe(0);
  });

  it('lets the other model answer when a stream breaks off', async () => {
    await connect();
    api.reply((res) => {
      startStream(res);
      res.end(sse(chunk({ content: 'half an ans' })));
    }, answer('whole answer'));
    const result = await chat({});
    expect(result.data.content).toBe('whole answer');
    expect(result.data.fallback.reason).toContain('before finishing');
  });

  it('says so when the answer was cut at the token limit', async () => {
    await connect();
    api.reply(answer('a long sto', 'length'));
    const result = await chat({ max_tokens: 3 });
    expect(result.data.finish_reason).toBe('length');
    expect(result.text).toMatch(/cut|limit/i);
  });
});

describe('cancellation and slow answers', () => {
  it('hangs up on DeepSeek when the client cancels', async () => {
    await connect();
    const controller = new AbortController();
    api.reply((res) => {
      startStream(res);
      res.write(sse(chunk({ content: 'thinking...' })));
      setTimeout(() => controller.abort(), 20);
    });
    await expect(chat({ session_id: 's' }, { signal: controller.signal })).rejects.toThrow();
    await api.requests[0].aborted;
    await delay(20);
    // No fallback request, nothing remembered
    expect(api.requests).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('does not remember an answer the client cancelled at the last moment', async () => {
    await connect();
    const controller = new AbortController();
    api.reply((res) => {
      startStream(res);
      res.write(sse(chunk({ content: 'all of it' })) + sse(chunk({}, 'stop')));
      setTimeout(() => controller.abort(), 20);
    });
    await expect(chat({ session_id: 's' }, { signal: controller.signal })).rejects.toThrow();
    await delay(50);
    expect(store.size).toBe(0);
  });

  it('gives up on a FIM answer that stops halfway', async () => {
    await connect({ REQUEST_TIMEOUT: '100', FALLBACK_ENABLED: 'false' });
    api.reply((res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"model":');
    });
    expect((await call('deepseek_fim', { prompt: 'x' })).isError).toBe(true);
  });

  it('gives up on a stream that goes silent', async () => {
    await connect({ REQUEST_TIMEOUT: '100', FALLBACK_ENABLED: 'false' });
    api.reply((res) => {
      startStream(res);
      res.write(sse(chunk({ content: 'hel' })));
    });
    const result = await chat({});
    expect(result.isError).toBe(true);
    await api.requests[0].aborted;
  });

  it('waits for a slow answer as long as DeepSeek sends keep-alives', async () => {
    await connect({ REQUEST_TIMEOUT: '100' });
    api.reply(async (res) => {
      startStream(res);
      for (let i = 0; i < 6; i++) {
        res.write(': keep-alive\n\n');
        await delay(50);
      }
      res.write(sse(chunk({ content: 'worth the wait' })));
      res.end(sse(chunk({}, 'stop')) + 'data: [DONE]\n\n');
    });
    expect((await chat({})).text).toContain('worth the wait');
  });
});

describe('JSON output', () => {
  const schema = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] };

  it('turns a bad response_schema down before paying for an answer', async () => {
    await connect();
    const result = await chat({ response_schema: { type: 'nonsense' } });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('Invalid response_schema');
    expect(api.requests).toHaveLength(0);
  });

  it('tells the model what was wrong and charges for both attempts', async () => {
    await connect();
    api.reply(answer('{"n":"one"}'), answer('{"n":1}'));
    const result = await chat({ response_schema: schema });
    const repair = api.requests[1].body.messages;
    expect(repair.at(-2)).toEqual({ role: 'assistant', content: '{"n":"one"}' });
    expect(repair.at(-1).content).toContain('/n must be number');
    expect(result.data.schema).toEqual({ valid: true, attempts: 1 });
    expect(result.data.content).toBe('{"n":1}');
    expect(result.data.usage.total_tokens).toBe(110);
    expect(result.data.request.total_tokens).toBe(220);
    // The text shows what was spent in all, not just on the last attempt
    expect(result.text).toContain('220');
  });

  it('sends the reasoning back with a repair request', async () => {
    await connect();
    api.reply(answer({ content: '{}', reasoning_content: 'hmm' }), answer('{"n":1}'));
    await chat({ response_schema: schema, tools: [WEATHER_TOOL], thinking: { type: 'enabled' } });
    expect(api.requests[1].body.messages.at(-2)).toMatchObject({ reasoning_content: 'hmm' });
  });

  it('hands over the first answer when the repair request fails', async () => {
    await connect({ FALLBACK_ENABLED: 'false' });
    api.reply(answer('{"n":"one"}'), failure(500, 'down'));
    const result = await chat({ response_schema: schema });
    expect(result.isError).toBeFalsy();
    expect(result.data.content).toBe('{"n":"one"}');
    expect(result.data.schema).toMatchObject({ valid: false });
    expect(result.data.schema.error).toContain('down');
  });

  it('does not repeat a request that ran into the token limit', async () => {
    await connect();
    api.reply(answer('{"n": 12', 'length'));
    const result = await chat({ response_schema: schema });
    expect(api.requests).toHaveLength(1);
    expect(result.data.schema.valid).toBe(false);
  });
});

describe('requests', () => {
  it('sends the key, asks for usage and always streams', async () => {
    await connect();
    api.reply(answer('hi'));
    await chat({ stream: false, temperature: 0.3, max_tokens: 393216, reasoning_effort: 'low' });
    const { authorization, path, body } = api.requests[0];
    expect(authorization).toBe('Bearer sk-test');
    expect(path).toBe('/chat/completions');
    expect(body).toMatchObject({
      model: 'deepseek-flash',
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: 'disabled' },
      temperature: 0.3,
      max_tokens: 393216,
    });
    expect(body).not.toHaveProperty('tools');
  });

  it('uses the Beta endpoint for FIM and reports a fallback there too', async () => {
    await connect();
    api.reply(failure(503), fimAnswer('return a + b'));
    const result = await call('deepseek_fim', { prompt: 'def add(a, b):\n  ', suffix: '\n' });
    expect(api.requests[0].path).toBe('/beta/completions');
    expect(result.data.text).toBe('return a + b');
    expect(result.data.fallback).toMatchObject({ fallbackModel: 'deepseek-v4-pro' });
  });

  it('follows DEFAULT_MODEL', async () => {
    await connect({ DEFAULT_MODEL: 'deepseek-v4-pro' });
    api.reply(answer('hi'), fimAnswer('x'));
    await chat({});
    await call('deepseek_fim', { prompt: 'x' });
    expect(api.requests.map((r) => r.body.model)).toEqual(['deepseek-v4-pro', 'deepseek-v4-pro']);
  });
});

it('describes its tools to the client', async () => {
  await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(['deepseek_chat', 'deepseek_fim', 'deepseek_sessions']);
  for (const tool of tools) {
    expect(tool.annotations).toBeDefined();
    expect(tool.inputSchema.type).toBe('object');
  }
});
