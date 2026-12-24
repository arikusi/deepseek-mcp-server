/**
 * Puts the server together. index.ts only decides how to run it.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Config } from './config.js';
import type { DeepSeekClient } from './deepseek-client.js';
import { registerAllPrompts } from './prompts/index.js';
import { registerAllResources } from './resources/index.js';
import { createServer } from './server.js';
import { SessionStore } from './session.js';
import { registerAllTools } from './tools/index.js';
import type { HttpAppOptions } from './transport-http.js';

/** One MCP server with everything registered, keeping sessions in `store` */
export function createAppServer(client: DeepSeekClient, store: SessionStore): McpServer {
  const server = createServer();
  registerAllTools(server, client, store);
  registerAllPrompts(server);
  registerAllResources(server);
  return server;
}

/**
 * Server factory for HTTP mode, called once per MCP session. The API client is
 * shared, the SessionStore must not be: one store per call is what keeps a
 * client from reading or deleting another client's conversations
 * (CVE-2026-55604).
 */
export function createHttpServerFactory(client: DeepSeekClient): () => McpServer {
  return () => createAppServer(client, new SessionStore());
}

export function httpOptionsFrom(config: Config): HttpAppOptions {
  return {
    host: config.httpHost,
    authToken: config.httpAuthToken,
    allowedHosts: config.httpAllowedHosts,
    allowUnprotectedBind: config.httpAllowUnprotectedBind,
    sessionTtlMs: config.sessionTtlMinutes * 60_000,
  };
}
