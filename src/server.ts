/**
 * MCP Server Factory
 * Creates and exports the McpServer instance with version from package.json
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { MAX_TOOL_INPUT_ELEMENTS } from './tool-info.js';

let version = '0.0.0';
try {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));
  version = pkg.version;
} catch {
  // Bundled without package.json next to it (e.g. Smithery)
}

export { version };

export function createServer(): McpServer {
  return new McpServer(
    {
      name: 'deepseek-mcp-server',
      version,
    },
    { maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS }
  );
}
