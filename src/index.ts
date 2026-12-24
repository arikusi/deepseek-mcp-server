#!/usr/bin/env node

/**
 * DeepSeek MCP Server
 * Model Context Protocol server for DeepSeek API integration
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAppServer, createHttpServerFactory, httpOptionsFrom } from './app.js';
import { loadConfig } from './config.js';
import { DeepSeekClient } from './deepseek-client.js';
import { ConfigError } from './errors.js';
import { version } from './server.js';
import { SessionStore } from './session.js';
import { startHttpTransport } from './transport-http.js';
import { UsageTracker } from './usage-tracker.js';

/** Runs next to the server, never in front of it: clients wait for the handshake. */
async function reportConnection(client: DeepSeekClient): Promise<void> {
  if (await client.testConnection()) {
    console.error('[DeepSeek MCP] API connection successful');
    return;
  }
  console.error('[DeepSeek MCP] Warning: Failed to connect to DeepSeek API');
  console.error('[DeepSeek MCP] Please check your API key and internet connection');
}

async function main() {
  // Load and validate configuration
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error('Error: ' + error.message);
      for (const issue of error.issues) {
        console.error(`  - ${issue.path}: ${issue.message}`);
      }
    }
    process.exit(1);
  }

  console.error(`[DeepSeek MCP] Starting server v${version}...`);
  const client = new DeepSeekClient();

  if (config.transport === 'http') {
    await startHttpTransport(
      createHttpServerFactory(client),
      config.httpPort,
      httpOptionsFrom(config)
    );
  } else {
    const store = new SessionStore();
    // Only here: in HTTP mode every client has its own store, and a count over
    // all of them would tell one client about the others.
    UsageTracker.getInstance().setSessionSource(() => store.list().length);
    await createAppServer(client, store).connect(new StdioServerTransport());
    console.error('[DeepSeek MCP] Server running on stdio');
  }

  if (!config.skipConnectionTest) await reportConnection(client);
}

// Error handling
process.on('uncaughtException', (error) => {
  console.error('[DeepSeek MCP] Uncaught exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error(
    '[DeepSeek MCP] Unhandled rejection at:',
    promise,
    'reason:',
    reason
  );
  process.exit(1);
});

// Smithery sandbox: allows scanning tools/resources without real credentials
export function createSandboxServer() {
  process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sandbox-key';
  process.env.SKIP_CONNECTION_TEST = 'true';
  loadConfig();
  return createAppServer(new DeepSeekClient(), new SessionStore());
}

// Start the server
main().catch((error) => {
  console.error('[DeepSeek MCP] Fatal error:', error);
  process.exit(1);
});
