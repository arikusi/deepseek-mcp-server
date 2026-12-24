/**
 * HTTP Transport for DeepSeek MCP Server
 * Implements the Streamable HTTP transport on Express.
 * Each MCP session gets its own McpServer instance; DeepSeekClient is shared.
 */

import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  hostHeaderValidation,
  localhostHostValidation,
} from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { CancelledNotificationSchema, isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { version } from './server.js';

/**
 * Express stops at 100 KB, which is a fraction of what a 1M context model
 * takes. 4 MB is the limit the MCP SDK uses for its own body parsing.
 */
const BODY_LIMIT = '4mb';

/** How long a shutdown waits for answers that are still being written */
const SHUTDOWN_GRACE_MS = 8_000;

const DEFAULT_SESSION_TTL_MS = 30 * 60_000;

export interface HttpAppOptions {
  /**
   * Hostname for DNS rebinding protection. Defaults to '127.0.0.1', which turns
   * on host-header validation. Set to '0.0.0.0' only when the deployment is
   * meant to be reachable from other hosts (e.g. inside a container) — pair it
   * with authToken and/or allowedHosts.
   */
  host?: string;
  /** When set, '/mcp' requires `Authorization: Bearer <token>`. '/health' stays open. */
  authToken?: string;
  /** Explicit allowed Host headers — keeps DNS rebinding protection on when binding to 0.0.0.0. */
  allowedHosts?: string[];
  /**
   * Bind a wildcard address anyway when neither authToken nor allowedHosts is
   * set. Off by default; see the refusal in startHttpTransport for why.
   */
  allowUnprotectedBind?: boolean;
  /** Close MCP sessions with no open request after this long. Default: 30 minutes. */
  sessionTtlMs?: number;
}

/** Constant-time string comparison to avoid leaking the token via response timing. */
function timingSafeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function sendRpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

interface HttpSession {
  transport: StreamableHTTPServerTransport;
  /** Requests being answered, including a listening GET stream */
  openRequests: number;
  lastUsedAt: number;
}

/** The live MCP sessions of one HTTP app */
export class HttpSessions {
  private readonly sessions = new Map<string, HttpSession>();
  private readonly pendingAnswers = new Set<Promise<unknown>>();

  get size(): number {
    return this.sessions.size;
  }

  get(id: string): StreamableHTTPServerTransport | undefined {
    return this.sessions.get(id)?.transport;
  }

  add(id: string, transport: StreamableHTTPServerTransport): void {
    this.sessions.set(id, { transport, openRequests: 0, lastUsedAt: Date.now() });
    console.error(`[DeepSeek MCP] HTTP session initialized: ${id}`);
  }

  remove(id: string): void {
    if (this.sessions.delete(id)) console.error(`[DeepSeek MCP] HTTP session closed: ${id}`);
  }

  /** Keep the session alive for as long as this response is open */
  trackRequest(id: string, req: Request, res: Response): void {
    const session = this.sessions.get(id);
    if (!session) return;
    // A GET only listens; it is never "answered", so shutdown ignores it
    const answer = req.method === 'POST' ? once(res, 'close') : undefined;
    if (answer) this.pendingAnswers.add(answer);
    session.openRequests++;
    session.lastUsedAt = Date.now();
    res.once('close', () => {
      if (answer) this.pendingAnswers.delete(answer);
      session.openRequests--;
      session.lastUsedAt = Date.now();
    });
  }

  /** Resolves once the tool calls running right now have been answered */
  async whenAnswered(): Promise<void> {
    await Promise.allSettled(this.pendingAnswers);
  }

  /**
   * Close sessions whose client went away without saying so. A client that
   * comes back gets a 404 and starts over, as the MCP spec has it.
   */
  async closeIdle(ttlMs: number, now = Date.now()): Promise<void> {
    const idle = [...this.sessions.values()].filter(
      (session) => session.openRequests === 0 && now - session.lastUsedAt > ttlMs
    );
    await Promise.all(idle.map((session) => session.transport.close()));
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((session) => session.transport.close()));
  }
}

export function createHttpApp(
  serverFactory: () => McpServer,
  opts: HttpAppOptions = {},
  sessions = new HttpSessions()
) {
  const { host = '127.0.0.1', authToken, allowedHosts } = opts;
  const app = express();
  app.disable('x-powered-by');

  // Cheap checks first: a request with a bad Host or token is turned away
  // before its body is read.
  if (allowedHosts) {
    app.use(hostHeaderValidation(allowedHosts));
  } else if (['127.0.0.1', 'localhost', '::1'].includes(host)) {
    app.use(localhostHostValidation());
  }

  // /health is intentionally left open so container/orchestrator health probes
  // work without credentials.
  if (authToken) {
    const expected = `Bearer ${authToken}`;
    app.use('/mcp', (req, res, next) => {
      const provided = req.headers['authorization'];
      if (typeof provided === 'string' && timingSafeStringEqual(provided, expected)) {
        next();
        return;
      }
      sendRpcError(res, 401, -32001, 'Unauthorized: missing or invalid bearer token');
    });
  }

  // Compressed bodies are refused, as in the SDK's own app: they would let a
  // small request unpack into a large one.
  app.use(express.json({ limit: BODY_LIMIT, inflate: false }));

  // Health check endpoint
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      version,
      uptime: process.uptime(),
      transport: 'http',
      timestamp: new Date().toISOString(),
    });
  });

  /** The transport a request belongs to. Answers the request itself if there is none. */
  function findTransport(req: Request, res: Response): StreamableHTTPServerTransport | undefined {
    const id = req.headers['mcp-session-id'];
    if (typeof id !== 'string') {
      sendRpcError(res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
      return undefined;
    }
    const transport = sessions.get(id);
    if (!transport) {
      // 404 tells the client to initialize again
      sendRpcError(res, 404, -32001, 'Session not found');
      return undefined;
    }
    sessions.trackRequest(id, req, res);
    return transport;
  }

  // POST /mcp — handle JSON-RPC requests
  app.post('/mcp', async (req, res) => {
    // New initialize request — create session
    if (!req.headers['mcp-session-id'] && isInitializeRequest(req.body)) {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.add(id, transport);
          sessions.trackRequest(id, req, res);
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) sessions.remove(transport.sessionId);
      };

      await serverFactory().connect(transport);
      await transport.handleRequest(req, res, req.body);
      return;
    }

    const transport = findTransport(req, res);
    if (!transport) return;
    await transport.handleRequest(req, res, req.body);

    // A cancelled call gets no answer, and the SDK leaves its response open.
    // That would keep the session alive and hold up a shutdown.
    for (const message of [req.body].flat()) {
      const cancelled = CancelledNotificationSchema.safeParse(message);
      const id = cancelled.data?.params.requestId;
      if (id !== undefined) transport.closeSSEStream(id);
    }
  });

  // GET /mcp — SSE stream for existing session
  app.get('/mcp', async (req, res) => {
    await findTransport(req, res)?.handleRequest(req, res);
  });

  // DELETE /mcp — terminate session
  app.delete('/mcp', async (req, res) => {
    const transport = findTransport(req, res);
    if (!transport) return;
    await transport.close();
    res.status(200).json({ status: 'session terminated' });
  });

  // Clients expect JSON-RPC, not Express's HTML error page
  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status: number = error?.status ?? 500;
    if (status === 413) {
      sendRpcError(res, 413, -32000, `Request body is larger than ${BODY_LIMIT}`);
    } else if (error?.type === 'entity.parse.failed') {
      sendRpcError(res, 400, -32700, 'Parse error: request body is not valid JSON');
    } else if (status >= 400 && status < 500) {
      sendRpcError(res, status, -32000, `Bad Request: ${error.message}`);
    } else {
      console.error('[DeepSeek MCP] HTTP error:', error);
      sendRpcError(res, 500, -32603, 'Internal server error');
    }
  };
  app.use(onError);

  return app;
}

/** True for a bind address that reaches every interface. */
export function isWildcardHost(host: string): boolean {
  try {
    // URL parsing brings the many spellings, such as 0 or ::ffff:0.0.0.0, into one
    const address = host.replace(/%.*$/, '');
    const { hostname } = new URL(`http://${address.includes(':') ? `[${address}]` : address}`);
    return ['0.0.0.0', '[::]', '[::ffff:0:0]'].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * True when the bind would leave /mcp with neither DNS rebinding protection
 * nor a credential. The SDK installs Host-header validation only for loopback
 * hosts or when allowedHosts is passed, so a wildcard bind with neither that
 * list nor a bearer token is reachable by any web page the operator visits.
 */
export function isUnprotectedBind(host: string, opts: HttpAppOptions = {}): boolean {
  return isWildcardHost(host) && !opts.authToken && !opts.allowedHosts?.length;
}

/**
 * Refuse an unprotected wildcard bind unless the operator opted in explicitly.
 *
 * Publishing the port on loopback does not make this safe: DNS rebinding
 * targets the loopback address the victim's own browser already reaches. We
 * refuse rather than auto-installing a guessed allowlist, because a guess would
 * start cleanly and then 403 every request from a legitimate reverse proxy,
 * turning a startup error into a runtime mystery.
 */
export function assertBindProtected(host: string, opts: HttpAppOptions = {}): void {
  if (!isUnprotectedBind(host, opts) || opts.allowUnprotectedBind) return;

  throw new Error(
    `[DeepSeek MCP] Refusing to bind ${host} without DNS rebinding protection. ` +
      'The /mcp endpoint holds your DEEPSEEK_API_KEY and would be reachable, ' +
      'unauthenticated, by any web page the operator visits. Set one of:\n' +
      '  HTTP_ALLOWED_HOSTS  a comma-separated Host allowlist, e.g. ' +
      '"localhost,127.0.0.1,[::1]" for a container published on loopback\n' +
      '  HTTP_AUTH_TOKEN     require `Authorization: Bearer <token>` on /mcp\n' +
      'or bind loopback directly with HTTP_HOST=127.0.0.1. ' +
      'HTTP_ALLOW_UNPROTECTED_BIND=true overrides this if you genuinely want an ' +
      'open endpoint.'
  );
}

export async function startHttpTransport(
  serverFactory: () => McpServer,
  port: number,
  opts: HttpAppOptions = {},
): Promise<Server> {
  const host = opts.host ?? '127.0.0.1';
  assertBindProtected(host, opts);

  if (isUnprotectedBind(host, opts)) {
    console.error(
      `[DeepSeek MCP] SECURITY WARNING: binding ${host} with no Host allowlist and no ` +
        'bearer token, because HTTP_ALLOW_UNPROTECTED_BIND=true. The /mcp endpoint is ' +
        'unauthenticated and open to DNS rebinding; anyone who reaches it can invoke ' +
        'tools and spend your DEEPSEEK_API_KEY.'
    );
  } else if (isWildcardHost(host) && !opts.authToken) {
    console.error(
      `[DeepSeek MCP] Note: binding ${host} with a Host allowlist but no HTTP_AUTH_TOKEN. ` +
        'Host validation stops DNS rebinding, but any client that can reach this port ' +
        'and send an allowed Host header can still invoke tools. Set HTTP_AUTH_TOKEN if ' +
        'the port is reachable beyond this host.'
    );
  }

  const sessions = new HttpSessions();
  const app = createHttpApp(serverFactory, opts, sessions);
  const httpServer = await new Promise<Server>((resolve, reject) => {
    // Express 5 hands a failed listen, such as a taken port, to this callback
    const server: Server = app.listen(port, host, (error?: Error) =>
      error ? reject(error) : resolve(server)
    );
  });

  console.error(`[DeepSeek MCP] HTTP transport listening on http://${host}:${port}`);
  console.error(`[DeepSeek MCP] Health check: http://${host}:${port}/health`);
  console.error(`[DeepSeek MCP] MCP endpoint: http://${host}:${port}/mcp`);
  console.error(
    `[DeepSeek MCP] Bearer-token auth on /mcp: ${opts.authToken ? 'ENABLED' : 'disabled'}`
  );

  const ttlMs = opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const sweep = setInterval(
    () => void sessions.closeIdle(ttlMs),
    Math.min(ttlMs, 60_000)
  );
  sweep.unref();

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.error('[DeepSeek MCP] Shutting down HTTP transport...');
    clearInterval(sweep);
    // Stop taking connections, let running tool calls finish, then hang up
    const drained = new Promise<void>((resolve) => httpServer.close(() => resolve()));
    httpServer.closeIdleConnections();
    await Promise.race([sessions.whenAnswered(), delay(SHUTDOWN_GRACE_MS)]);
    await sessions.closeAll();
    httpServer.closeAllConnections();
    await drained;
    process.exit(0);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return httpServer;
}
