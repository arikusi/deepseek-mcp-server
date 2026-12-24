/**
 * HTTP mode as index.ts runs it: the real config, options and server factory,
 * driven by real MCP clients.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { once } from 'node:events';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpServerFactory, httpOptionsFrom } from './app.js';
import { loadConfig, resetConfig } from './config.js';
import { DeepSeekClient } from './deepseek-client.js';
import { answer, FakeDeepSeek, startStream } from './testing/fake-deepseek.js';
import { assertBindProtected, createHttpApp, HttpSessions } from './transport-http.js';

const api = new FakeDeepSeek();
let server: Server;
let port: number;
let sessions: HttpSessions;
let clients: Client[];

async function start(env: Record<string, string> = {}): Promise<void> {
  vi.stubEnv('DEEPSEEK_API_KEY', 'sk-test');
  vi.stubEnv('DEEPSEEK_BASE_URL', await api.start());
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  resetConfig();
  const config = loadConfig();
  sessions = new HttpSessions();
  server = createHttpApp(
    createHttpServerFactory(new DeepSeekClient()),
    httpOptionsFrom(config),
    sessions
  ).listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
}

async function connect(headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers },
  });
  await client.connect(transport);
  clients.push(client);
  const callText = async (name: string, args: Record<string, unknown>) =>
    ((await client.callTool({ name, arguments: args })) as any).content[0].text as string;
  return { client, transport, callText };
}

/** fetch() refuses to set Host, so this goes through node:http */
function request(
  method: string,
  headers: Record<string, string> = {},
  body?: string | Buffer,
  path = '/mcp'
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, async (res) => {
      let text = '';
      for await (const part of res) text += part;
      resolve({ status: res.statusCode!, json: text ? JSON.parse(text) : undefined });
    });
    req.on('error', reject);
    req.end(body);
  });
}
const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

beforeEach(() => {
  clients = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await api.stop();
  api.reset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetConfig();
});

describe('isolation between clients (CVE-2026-55604)', () => {
  it('keeps conversations private even under the same session_id', async () => {
    await start();
    const [alice, bob] = [await connect(), await connect()];
    api.reply(answer('noted'), answer('hello'));
    await alice.callText('deepseek_chat', {
      session_id: 'shared-name',
      messages: [{ role: 'user', content: 'my secret' }],
    });

    expect(await bob.callText('deepseek_sessions', { action: 'list' })).toContain('No active');
    await bob.callText('deepseek_chat', {
      session_id: 'shared-name',
      messages: [{ role: 'user', content: 'what do you know?' }],
    });
    expect(JSON.stringify(api.requests[1].body)).not.toContain('my secret');

    await bob.callText('deepseek_sessions', { action: 'clear' });
    expect(await alice.callText('deepseek_sessions', { action: 'list' })).toContain('shared-name');
  });
});

describe('protection taken from the environment', () => {
  it('asks for HTTP_AUTH_TOKEN on every method of /mcp but not on /health', async () => {
    await start({ HTTP_AUTH_TOKEN: 'token-abc' });
    for (const method of ['GET', 'POST', 'DELETE']) {
      expect((await request(method)).status).toBe(401);
      // Same length, so a length check alone would let it through
      expect((await request(method, { authorization: 'Bearer token-abd' })).status).toBe(401);
    }
    expect((await request('GET', {}, undefined, '/health')).status).toBe(200);
    const { client } = await connect({ authorization: 'Bearer token-abc' });
    expect((await client.listTools()).tools).toHaveLength(3);
  });

  it('turns an unauthorized request away before reading its body', async () => {
    await start({ HTTP_AUTH_TOKEN: 'token-abc' });
    expect((await request('POST', JSON_HEADERS, '{not json')).status).toBe(401);
  });

  it('checks the Host header against HTTP_ALLOWED_HOSTS, or for localhost', async () => {
    await start({ HTTP_HOST: '0.0.0.0', HTTP_ALLOWED_HOSTS: 'mcp.example.com' });
    const get = (host: string) => request('GET', { host }, undefined, '/health');
    expect((await get('evil.example')).status).toBe(403);
    expect((await get('mcp.example.com')).status).toBe(200);
  });

  it('refuses an open bind unless told otherwise', () => {
    const optionsFor = (env: Record<string, string>) => {
      vi.stubEnv('DEEPSEEK_API_KEY', 'sk-test');
      vi.stubEnv('HTTP_HOST', '0.0.0.0');
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      resetConfig();
      return httpOptionsFrom(loadConfig());
    };
    expect(() => assertBindProtected('0.0.0.0', optionsFor({}))).toThrow();
    // Anything but the exact word is not consent
    expect(() =>
      assertBindProtected('0.0.0.0', optionsFor({ HTTP_ALLOW_UNPROTECTED_BIND: '1' }))
    ).toThrow();
    expect(() =>
      assertBindProtected('0.0.0.0', optionsFor({ HTTP_ALLOW_UNPROTECTED_BIND: 'true' }))
    ).not.toThrow();
  });
});

describe('requests that go wrong', () => {
  const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

  it('tells a client with a stale session to start over, and one without to send it', async () => {
    await start();
    // "__proto__" used to find something in a plain object
    for (const id of ['gone', '__proto__', 'constructor']) {
      for (const method of ['GET', 'POST', 'DELETE']) {
        const headers = { ...JSON_HEADERS, 'mcp-session-id': id };
        const res = await request(method, headers, method === 'POST' ? ping : undefined);
        expect([res.status, res.json.error.code]).toEqual([404, -32001]);
      }
    }
    expect((await request('POST', JSON_HEADERS, ping)).status).toBe(400);
  });

  it('answers unreadable and oversized bodies in JSON-RPC', async () => {
    await start();
    const broken = await request('POST', JSON_HEADERS, '{"jsonrpc":');
    expect([broken.status, broken.json.error.code]).toEqual([400, -32700]);
    const large = await request('POST', JSON_HEADERS, JSON.stringify('x'.repeat(5_000_000)));
    expect([large.status, large.json.jsonrpc]).toEqual([413, '2.0']);
    const gzip = { ...JSON_HEADERS, 'content-encoding': 'gzip' };
    const compressed = await request('POST', gzip, gzipSync(ping));
    expect([compressed.status, compressed.json.jsonrpc]).toEqual([415, '2.0']);
  });

  it('takes a prompt well past the 100 KB default of Express', async () => {
    await start({ MAX_MESSAGE_LENGTH: '1000000' });
    const { callText } = await connect();
    api.reply(answer('read it all'));
    const content = 'x'.repeat(500_000);
    expect(await callText('deepseek_chat', { messages: [{ role: 'user', content }] })).toContain(
      'read it all'
    );
  });
});

it('closes the response of a cancelled call, so it cannot hold up a shutdown', async () => {
  await start();
  const { client } = await connect();
  api.reply((res) => startStream(res));
  const controller = new AbortController();
  const call = client.callTool(
    { name: 'deepseek_chat', arguments: { messages: [{ role: 'user', content: 'hi' }] } },
    undefined,
    { signal: controller.signal }
  );
  await vi.waitFor(() => expect(api.requests).toHaveLength(1));
  controller.abort();
  await expect(call).rejects.toThrow();
  await sessions.whenAnswered();
});

describe('idle sessions', () => {
  const HOUR = 60 * 60_000;

  it('closes them, but not while a request or listening stream is open', async () => {
    await start();
    const methods: Array<string | undefined> = [];
    server.on('request', (req) => methods.push(req.method));
    const { client, transport } = await connect();
    // The SDK client opens its listening stream right after connecting
    await vi.waitFor(() => expect(methods).toContain('GET'));
    await client.ping();
    await sessions.closeIdle(HOUR, Date.now() + 2 * HOUR);
    expect(sessions.size).toBe(1);

    const id = transport.sessionId!;
    await client.close();
    await vi.waitFor(async () => {
      await sessions.closeIdle(HOUR, Date.now() + 2 * HOUR);
      expect(sessions.size).toBe(0);
    });
    expect((await request('GET', { ...JSON_HEADERS, 'mcp-session-id': id })).status).toBe(404);
  });

  it('keeps them until the limit is reached', async () => {
    await start();
    const init = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '1' } },
    };
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(init),
    });
    await res.text();
    await sessions.closeIdle(HOUR, Date.now() + HOUR / 2);
    expect(sessions.size).toBe(1);
    await vi.waitFor(async () => {
      await sessions.closeIdle(HOUR, Date.now() + 2 * HOUR);
      expect(sessions.size).toBe(0);
    });
  });
});
