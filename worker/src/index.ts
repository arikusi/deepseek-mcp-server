/**
 * DeepSeek MCP Server, hosted on Cloudflare Workers.
 *
 * Stateless Streamable HTTP with BYOK (Bring Your Own Key): callers send their
 * DeepSeek API key as the bearer token, and it goes nowhere but to DeepSeek.
 */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { version } from '../package.json';
import { createMcpServer, describeTools } from './tools.js';

const NAME = 'deepseek-mcp-server';
const DOCS_URL = 'https://github.com/arikusi/deepseek-mcp-server';

/** More text than a 1M token context holds, and little enough for an isolate */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};
const PREFLIGHT_HEADERS = {
  ...CORS_HEADERS,
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Max-Age': '86400',
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...CORS_HEADERS, ...headers } });
}

function extractApiKey(request: Request): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization')?.trim() ?? '')?.[1];
}

async function handleMcp(request: Request): Promise<Response> {
  // Stateless mode has no stream to listen to and no session to delete
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST for MCP requests.' }, 405, {
      Allow: 'POST, OPTIONS',
    });
  }

  const apiKey = extractApiKey(request);
  if (!apiKey) {
    return json(
      {
        error:
          'Authorization required. Send your DeepSeek API key as: Authorization: Bearer <key>',
      },
      401
    );
  }

  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    return json({ error: 'Request body is larger than 8 MB' }, 413);
  }

  // A fresh server per request, so nothing can be shared between callers
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await createMcpServer(apiKey).connect(transport);

  const response = await transport.handleRequest(request);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

/** Lets registries such as Smithery list the tools without connecting */
function serverCard() {
  return {
    name: NAME,
    version,
    description:
      'MCP server for DeepSeek AI — chat, reasoning, function calling, JSON mode, fill-in-the-middle (FIM), cost tracking',
    transport: { type: 'streamable-http', url: 'https://deepseek-mcp.tahirl.com/mcp' },
    capabilities: { tools: true, prompts: false, resources: false },
    tools: describeTools(),
    auth: { type: 'bearer', description: 'DeepSeek API key as Bearer token' },
    icon: 'https://raw.githubusercontent.com/arikusi/deepseek-mcp-server/main/icon.png',
    docs: DOCS_URL,
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: PREFLIGHT_HEADERS });

    switch (new URL(request.url).pathname) {
      case '/mcp':
        return handleMcp(request);
      case '/health':
        return json({
          status: 'ok',
          version,
          transport: 'cloudflare-workers',
          timestamp: new Date().toISOString(),
        });
      case '/.well-known/mcp/server-card.json':
        return json(serverCard());
      case '/':
        return json({
          name: NAME,
          version,
          description: 'MCP server for DeepSeek AI models — BYOK (Bring Your Own Key)',
          endpoints: { mcp: '/mcp', health: '/health' },
          auth: 'Send your DeepSeek API key as Authorization: Bearer <key>',
          docs: DOCS_URL,
        });
      default:
        return json({ error: 'Not Found' }, 404);
    }
  },
};
