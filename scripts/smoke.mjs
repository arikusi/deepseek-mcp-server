/**
 * Runs a built package the way users do, as a process, and checks what unit
 * tests cannot see: startup, exit codes and shutdown.
 *
 *   node scripts/smoke.mjs [path/to/dist/index.js]
 *
 * Needs no API key and makes no request to DeepSeek.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const entry = process.argv[2] ?? fileURLToPath(new URL('../dist/index.js', import.meta.url));

function start(env = {}) {
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, DEEPSEEK_API_KEY: 'smoke', SKIP_CONNECTION_TEST: 'true', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.log = '';
  child.stderr.on('data', (data) => (child.log += data));
  child.exited = once(child, 'exit').then(([code]) => code);
  return child;
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '1.0.0' },
  },
};

async function stdio() {
  const child = start();
  const messages = [initialize, { jsonrpc: '2.0', method: 'notifications/initialized' }];
  messages.push({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  for (const message of messages) child.stdin.write(JSON.stringify(message) + '\n');

  let output = '';
  for await (const data of child.stdout) {
    output += data;
    if (output.includes('"id":2') && output.endsWith('\n')) break;
  }
  // Every line on stdout has to be JSON-RPC, a stray log would break clients
  const replies = output.trim().split('\n').map((line) => JSON.parse(line));
  const tools = replies.find((reply) => reply.id === 2).result.tools.map((tool) => tool.name);
  assert.deepEqual(tools, ['deepseek_chat', 'deepseek_fim', 'deepseek_sessions']);
  child.kill();
  await child.exited;
  return replies.find((reply) => reply.id === 1).result.serverInfo.version;
}

async function httpMode() {
  // Ask the system for a free port, then see what happens when it is taken
  const blocker = createServer().listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  const port = String(blocker.address().port);
  const env = { TRANSPORT: 'http', HTTP_PORT: port };

  const refused = start(env);
  assert.equal(await refused.exited, 1, 'a taken port must end the process with code 1');
  assert.match(refused.log, /EADDRINUSE/);
  await new Promise((resolve) => blocker.close(resolve));

  const child = start(env);
  while (!child.log.includes('listening on')) await once(child.stderr, 'data');
  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.status, 'ok');
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(initialize),
  });
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('mcp-session-id'));
  await response.text();

  child.kill('SIGTERM');
  const code = await child.exited;
  // Windows has no signals, there the process is simply ended
  if (process.platform !== 'win32') assert.equal(code, 0, 'SIGTERM must end the server cleanly');
  return health.version;
}

async function badConfig() {
  const child = start({ REQUEST_TIMEOUT: '60s' });
  assert.equal(await child.exited, 1);
  assert.match(child.log, /REQUEST_TIMEOUT/);
}

const [stdioVersion, httpVersion] = await Promise.all([stdio(), httpMode(), badConfig()]);
assert.equal(stdioVersion, httpVersion);
console.log(`Smoke test passed, version ${stdioVersion}`);
