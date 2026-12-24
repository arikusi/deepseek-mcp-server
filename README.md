<p align="center">
  <img src="icon.png" alt="DeepSeek MCP Server" width="120" />
</p>

<h1 align="center">DeepSeek MCP Server</h1>

<p align="center">
  MCP server for DeepSeek (deepseek-flash and deepseek-v4-pro, 1M context) with multi-turn sessions, function calling, thinking mode, and peak-aware cost tracking.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@arikusi/deepseek-mcp-server"><img src="https://img.shields.io/npm/v/@arikusi/deepseek-mcp-server.svg" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@arikusi/deepseek-mcp-server"><img src="https://img.shields.io/npm/dm/@arikusi/deepseek-mcp-server.svg" alt="npm downloads" /></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/node/v/@arikusi/deepseek-mcp-server.svg" alt="Node.js Version" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-7.0-blue.svg" alt="TypeScript" /></a>
  <a href="https://api-docs.deepseek.com"><img src="https://img.shields.io/badge/DeepSeek-V4.1-7c3aed.svg" alt="DeepSeek V4.1" /></a>
  <a href="https://github.com/arikusi/deepseek-mcp-server/actions"><img src="https://github.com/arikusi/deepseek-mcp-server/workflows/CI/badge.svg" alt="Build Status" /></a>
</p>

<p align="center">
  Compatible with Claude Code, Gemini CLI, Cursor, Windsurf, and any MCP-compatible client.<br />
  Officially listed on the <a href="https://registry.modelcontextprotocol.io/?q=io.github.arikusi"><strong>MCP Registry</strong></a>, <a href="https://glama.ai/mcp/servers/arikusi/deepseek-mcp-server">Glama</a>, <a href="https://lobehub.com/mcp/arikusi-deepseek-mcp-server">LobeHub</a>, and <a href="https://fronteir.ai/mcp/arikusi-deepseek-mcp-server">Fronteir AI</a>.
</p>

<p align="center">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.arikusi"><img src="https://img.shields.io/badge/Official_MCP_Registry-active-brightgreen" alt="Official MCP Registry" /></a>
  <a href="https://lobehub.com/mcp/arikusi-deepseek-mcp-server"><img src="https://lobehub.com/badge/mcp/arikusi-deepseek-mcp-server" alt="LobeHub" /></a>
</p>

<p align="center">
  <a href="https://glama.ai/mcp/servers/arikusi/deepseek-mcp-server">
    <img width="380" height="200" src="https://glama.ai/mcp/servers/arikusi/deepseek-mcp-server/badge" alt="Glama Badge" />
  </a>
</p>

> **2.6.0 repairs function calling.** Tool results can be sent back over as many rounds as it takes, with or without sessions, and answers that were cut off or broke down on the way are no longer passed off as complete. The [changelog](CHANGELOG.md) has the full list.

## Quick Start

### Remote (No Install)

Use the hosted endpoint directly, without npm or Node.js. Bring your own DeepSeek API key:

**Claude Code:**
```bash
claude mcp add --transport http deepseek \
  https://deepseek-mcp.tahirl.com/mcp \
  --header "Authorization: Bearer YOUR_DEEPSEEK_API_KEY"
```

**Cursor / Windsurf / VS Code:**
```json
{
  "mcpServers": {
    "deepseek": {
      "url": "https://deepseek-mcp.tahirl.com/mcp",
      "headers": {
        "Authorization": "Bearer ${DEEPSEEK_API_KEY}"
      }
    }
  }
}
```

The hosted endpoint keeps nothing between requests. It offers `deepseek_chat` and `deepseek_fim`; sessions, `response_schema`, image input, model fallback, prompts and resources need the local server.

### Local (stdio)

**Claude Code:**
```bash
claude mcp add -s user deepseek npx @arikusi/deepseek-mcp-server -e DEEPSEEK_API_KEY=your-key-here
```

**Gemini CLI:**
```bash
gemini mcp add deepseek npx @arikusi/deepseek-mcp-server -e DEEPSEEK_API_KEY=your-key-here
```

**Scope options** (Claude Code):
* `-s user`: Available in all your projects (recommended)
* `-s local`: Only in current project (default)
* `-s project`: Project-specific `.mcp.json` file

**Get your API key:** [https://platform.deepseek.com](https://platform.deepseek.com)

---

## Features

* **DeepSeek V4.1 Flash and V4 Pro**: `deepseek-flash` and `deepseek-v4-pro`, both with 1M context and optional chain-of-thought thinking mode
* **Multi-Turn Sessions**: Conversation context preserved across requests via `session_id` parameter
* **Model Fallback & Circuit Breaker**: Automatic fallback between models with circuit breaker protection against cascading failures
* **MCP Resources**: `deepseek://models`, `deepseek://config` and `deepseek://usage` for model info, configuration and usage stats
* **Thinking Mode**: Enable chain-of-thought reasoning on either model with `thinking: {type: "enabled"}`
* **JSON Output Mode**: Structured JSON responses with `json_mode: true`
* **Schema-Validated JSON**: Pass a `response_schema` and the server validates the output against it, with bounded repair retries and a time limit that catches runaway regex patterns
* **Function Calling**: OpenAI-compatible tool use with up to 128 tool definitions, over several rounds, stateless or in a session
* **Fill-in-the-Middle (FIM)**: Code and content completion between a prefix and suffix via the `deepseek_fim` tool
* **Cache-Aware Cost Tracking**: Automatic cost calculation with cache hit/miss breakdown, priced at the peak or off-peak rate that applied when the request ran
* **Session Management Tool**: List, delete, and clear sessions via `deepseek_sessions` tool
* **Configurable**: Environment-based configuration with validation
* **12 Prompt Templates**: Templates for debugging, code review, function calling, and more
* **Made for Long Answers**: Requests are streamed from DeepSeek, report progress to the client, and stop when the client cancels
* **Multimodal Ready**: Content part types for text + image input (enable with `ENABLE_MULTIMODAL=true`)
* **Remote Endpoint**: Hosted at `deepseek-mcp.tahirl.com/mcp`, BYOK (Bring Your Own Key), no install needed
* **HTTP Transport**: Self-hosted remote access via Streamable HTTP with `TRANSPORT=http`
* **Docker Ready**: Multi-stage Dockerfile with health checks for containerized deployment
* **Tested**: 456 tests, 93% line coverage
* **Type-Safe**: Full TypeScript implementation
* **MCP Compatible**: Works with any MCP-compatible CLI (Claude Code, Gemini CLI, etc.)

## Installation

### Prerequisites

* Node.js 22+
* A DeepSeek API key (get one at [https://platform.deepseek.com](https://platform.deepseek.com))

### Manual Installation

If you prefer to install manually:

```bash
npm install -g @arikusi/deepseek-mcp-server
```

### From Source

1. **Clone the repository**

```bash
git clone https://github.com/arikusi/deepseek-mcp-server.git
cd deepseek-mcp-server
```

2. **Install dependencies**

```bash
npm install
```

3. **Build the project**

```bash
npm run build
```

## Usage

Once configured, your MCP client will have access to `deepseek_chat`, `deepseek_fim`, and `deepseek_sessions` tools, plus 3 MCP resources.

**Example prompts:**
```
"Use DeepSeek to explain quantum computing"
"Ask DeepSeek Reasoner to solve: If I have 10 apples and buy 5 more..."
```

Your MCP client will automatically call the `deepseek_chat` tool.

### Manual Configuration (Advanced)

If your MCP client doesn't support the `add` command, manually add to your config file:

```json
{
  "mcpServers": {
    "deepseek": {
      "command": "npx",
      "args": ["@arikusi/deepseek-mcp-server"],
      "env": {
        "DEEPSEEK_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

**Config file locations:**
* **Claude Code**: `~/.claude.json` (add to `projects["your-project-path"].mcpServers` section)
* **Other MCP clients**: Check your client's documentation for config file location

## Available Tools

### `deepseek_chat`

Chat with DeepSeek AI models with automatic cost tracking and function calling support.

**Parameters:**

* `messages` (required): Array of conversation messages
  * `role`: "system" | "user" | "assistant" | "tool"
  * `content`: Message text, or an array of text and image parts when multimodal input is enabled. May be `null` on an assistant message that only called tools
  * `tool_calls` (optional): On assistant messages, the calls the model made
  * `reasoning_content` (optional): On assistant messages, the reasoning returned with those calls
  * `tool_call_id` (optional): Required for tool role messages
* `model` (optional): "deepseek-flash" (default) or "deepseek-v4-pro". The legacy names "deepseek-v4-flash", "deepseek-chat" and "deepseek-reasoner" are still accepted and resolve to deepseek-flash (reasoner always thinks); prefer "deepseek-flash".
* `temperature` (optional): 0-2, controls randomness (default: 1.0). Ignored when thinking mode is enabled.
* `max_tokens` (optional): Maximum tokens to generate, up to 393216. When left out, DeepSeek stops at 8K tokens, at 64K in thinking mode, or at 128K with `reasoning_effort: "max"`
* `stream` (optional): Has no effect and is kept for compatibility. Requests are always streamed from DeepSeek, and the tool returns the complete answer
* `tools` (optional): Array of tool definitions for function calling (max 128)
* `tool_choice` (optional): "auto" | "none" | "required" | `{type: "function", function: {name: "..."}}`
* `thinking` (optional): Toggle thinking mode, `{type: "enabled"}` to reason or `{type: "disabled"}` for a fast answer (non-thinking is the default)
* `reasoning_effort` (optional): "low", "high" (default) or "max", applies only while thinking mode is active
* `json_mode` (optional): Enable JSON output mode (supported by both models)
* `response_schema` (optional): A JSON Schema to validate the model output against. Implies JSON output. The server validates the parsed result and, on failure, issues up to `RESPONSE_SCHEMA_MAX_RETRIES` repair retries (default 2, set 0 to disable) that feed the validation error back to the model. Drafts 07, 2019-09 and 2020-12 are supported. An unusable schema is reported before anything is sent to DeepSeek.
* `session_id` (optional): Session ID for multi-turn conversations. Previous context is automatically prepended.

**Response includes:**
* Content with formatting (recovered as clean JSON when JSON output is requested)
* Function call results (if tools were used)
* A note when the answer is incomplete, for example because it reached `max_tokens`
* Request information (tokens, model, cost in USD)
* `structuredContent.request`: a self-contained per-request usage and cost summary (token counts, cache hit/miss, `cost_usd`, and the `pricing_tier` it was priced at), aggregated across any repair retries
* `structuredContent.effective` and `fallback`: what was actually sent after alias/thinking resolution, and any silent model fallback that fired
* `structuredContent.schema`: when `response_schema` is used, `{valid, attempts, error?}`; `json_parse_error` when JSON output could not be recovered

**Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "Explain the theory of relativity in simple terms"
    }
  ],
  "model": "deepseek-flash",
  "temperature": 0.7,
  "max_tokens": 1000
}
```

**Reasoning Example (deepseek-flash with thinking enabled):**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "If I have 10 apples and eat 3, then buy 5 more, how many do I have?"
    }
  ],
  "model": "deepseek-flash",
  "thinking": { "type": "enabled" }
}
```

Thinking mode returns the chain-of-thought in `<thinking>` tags followed by the final answer.

**DeepSeek V4 Pro Example (hardest tasks):**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "Prove that the square root of 2 is irrational."
    }
  ],
  "model": "deepseek-v4-pro",
  "thinking": { "type": "enabled" }
}
```

**Function Calling Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "What's the weather in Istanbul?"
    }
  ],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_weather",
        "description": "Get current weather for a location",
        "parameters": {
          "type": "object",
          "properties": {
            "location": {
              "type": "string",
              "description": "City name"
            }
          },
          "required": ["location"]
        }
      }
    }
  ],
  "tool_choice": "auto"
}
```

When the model decides to call a function, the response includes `tool_calls` with the function name and arguments. Run the function and send the result back. DeepSeek wants to see the whole exchange, so repeat the assistant message with its `tool_calls`, and with its `reasoning_content` if it had any:

```json
{
  "messages": [
    { "role": "user", "content": "What's the weather in Istanbul?" },
    {
      "role": "assistant",
      "content": null,
      "tool_calls": [
        {
          "id": "call_abc123",
          "type": "function",
          "function": { "name": "get_weather", "arguments": "{\"location\": \"Istanbul\"}" }
        }
      ]
    },
    { "role": "tool", "tool_call_id": "call_abc123", "content": "18C, light rain" }
  ],
  "tools": ["... the same tool definitions as before ..."]
}
```

With a `session_id` the server remembers the exchange, and the `tool` message alone is enough.

**Thinking Mode Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "Analyze the time complexity of quicksort"
    }
  ],
  "model": "deepseek-flash",
  "thinking": { "type": "enabled" }
}
```

When thinking mode is enabled, `temperature` is ignored.

**JSON Output Mode Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "Return a json object with name, age, and city fields for a sample user"
    }
  ],
  "model": "deepseek-flash",
  "json_mode": true
}
```

JSON mode ensures the model outputs valid JSON. Include the word "json" in your prompt for best results. Supported by all models.

**Schema-Validated JSON Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "Classify this review sentiment as json: \"Absolutely loved it\""
    }
  ],
  "model": "deepseek-flash",
  "response_schema": {
    "type": "object",
    "properties": {
      "sentiment": { "type": "string", "enum": ["positive", "negative", "neutral"] },
      "confidence": { "type": "number", "minimum": 0, "maximum": 1 }
    },
    "required": ["sentiment", "confidence"],
    "additionalProperties": false
  }
}
```

The server validates the parsed output against the schema. If it does not match, it retries up to `RESPONSE_SCHEMA_MAX_RETRIES` times (default 2), feeding the validation error back to the model, and returns the first schema-valid object. A persistent mismatch is surfaced as `structuredContent.schema.valid = false` rather than a silently coerced answer. If the model answers with a function call instead, the schema is not applied. Compiling a schema may take 3 seconds and checking an answer 1 second, so a regex pattern that backtracks catastrophically (ReDoS) ends in an error, not in a blocked server.

**Multi-Turn Session Example:**

```json
{
  "messages": [
    {
      "role": "user",
      "content": "What is the capital of France?"
    }
  ],
  "session_id": "my-session-1"
}
```

Use the same `session_id` across requests to maintain conversation context. Messages are stored in memory and prepended automatically. When a session grows past `MAX_SESSION_MESSAGES`, the oldest turns are dropped and the system prompt stays. A request that fails leaves the session as it was. In HTTP transport each connected MCP session has its own isolated session store, so a `session_id` created by one HTTP client is not visible to another (see HTTP Transport below).

### `deepseek_fim`

Fill-in-the-Middle completion. You give a `prompt` (the prefix) and an optional `suffix`, and the model completes the text in between. It is built for code completion and content infilling rather than conversation. FIM runs on DeepSeek's Beta endpoint in non-thinking mode, and the API caps output at 4096 tokens.

**Parameters:**

* `prompt` (required): The prefix text before the gap. For code completion, this is the code up to the cursor.
* `suffix` (optional): The text after the gap. The model fills the space between `prompt` and `suffix`.
* `model` (optional): "deepseek-flash" (default) or "deepseek-v4-pro". The legacy names "deepseek-v4-flash", "deepseek-chat" and "deepseek-reasoner" are still accepted and resolve to deepseek-flash (FIM has no thinking mode).
* `max_tokens` (optional): Maximum tokens to generate, up to 4096.
* `temperature` (optional): 0-2, controls randomness (default: 1.0).
* `stop` (optional): A stop string or an array of up to 16 stop strings.

**Response includes:**
* The completion text
* Request information (tokens, model, cost in USD)
* Structured data with `text`, `usage`, `finish_reason`, `cost_usd` and `pricing_tier` fields, plus `fallback` when the other model answered

**Example (code completion):**

```json
{
  "prompt": "def fib(n):\n    if n < 2:\n        return n\n    return ",
  "suffix": "\n\nprint(fib(10))",
  "model": "deepseek-flash",
  "max_tokens": 64
}
```

The model returns the missing middle, e.g. `fib(n-1) + fib(n-2)`, using both the prefix and the suffix as context. Available on both the npm/stdio server and the hosted worker endpoint.

### `deepseek_sessions`

Manage conversation sessions.

**Parameters:**
* `action` (required): "list" | "clear" | "delete"
* `session_id` (optional): Required when action is "delete"

**Examples:**
```json
{"action": "list"}
{"action": "delete", "session_id": "my-session-1"}
{"action": "clear"}
```

## Available Resources

MCP Resources provide read-only data about the server:

| Resource URI | Description |
|-------------|-------------|
| `deepseek://models` | Available models with capabilities, context limits, and pricing |
| `deepseek://config` | Current server configuration (API key masked) |
| `deepseek://usage` | Real-time usage statistics (requests, tokens, costs, sessions) |

## Model Fallback & Circuit Breaker

When DeepSeek is overloaded or fails (HTTP 429 or 5xx, or a stream that breaks off), the server automatically falls back to the other model:
* `deepseek-flash` fails → tries `deepseek-v4-pro`
* `deepseek-v4-pro` fails → tries `deepseek-flash`

The legacy names (which resolve to deepseek-flash) fall back to `deepseek-v4-pro`.

There is no fallback for errors the other model would answer with as well: a bad request, a wrong key, an empty balance, or no connection to DeepSeek at all. Requests with images stay on `deepseek-flash`, because `deepseek-v4-pro` accepts images but cannot see them.

Each model has a circuit breaker that protects against cascading failures. Mistakes in a request do not count:
* After `CIRCUIT_BREAKER_THRESHOLD` consecutive failures (default: 5), the circuit **opens** (fast-fail mode)
* After `CIRCUIT_BREAKER_RESET_TIMEOUT` ms (default: 30000), it enters **half-open** state and sends a probe request
* If the probe succeeds, the circuit **closes** and normal operation resumes

Fallback can be disabled with `FALLBACK_ENABLED=false`.

## Available Prompts

Prompt templates (12 total):

### Core Reasoning
* **debug_with_reasoning**: Debug code with step-by-step analysis
* **code_review_deep**: Comprehensive code review (security, performance, quality)
* **research_synthesis**: Research topics and create structured reports
* **strategic_planning**: Create strategic plans with reasoning
* **explain_like_im_five**: Explain complex topics in simple terms

### Advanced
* **mathematical_proof**: Prove mathematical statements rigorously
* **argument_validation**: Analyze arguments for logical fallacies
* **creative_ideation**: Generate creative ideas with feasibility analysis
* **cost_comparison**: Compare LLM costs for tasks
* **pair_programming**: Interactive coding with explanations

### Function Calling
* **function_call_debug**: Debug function calling issues with tool definitions and messages
* **create_function_schema**: Generate JSON Schema for function calling from natural language

Each prompt is optimized for thinking mode (deepseek-flash with `thinking: {type: "enabled"}`) to provide detailed reasoning.

## Models

Both models have a 1M-token context window, up to 384K output tokens, and support function calling, JSON mode, and optional chain-of-thought thinking. They are non-thinking by default here for fast responses; enable reasoning with `thinking: {type: "enabled"}`.

DeepSeek bills by time of day. Peak is 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday, and costs twice the off-peak rate; every other hour is off-peak, and so are weekends and Chinese public holidays (the server knows them through 2027). The cost this server reports uses whichever rate applied when the request ran. Prices below are USD per 1M tokens, from DeepSeek's pricing page as of 2026-12-24.

### deepseek-flash (default)

* **Model**: DeepSeek-V4.1-Flash-1214
* **Best for**: General conversations, coding, content generation, agent loops
* **Context**: 1M tokens
* **Max Output**: 384K tokens
* **Off-peak**: $0.003 cache hit, $0.15 cache miss, $0.60 output
* **Peak**: $0.006 cache hit, $0.30 cache miss, $1.20 output

### deepseek-v4-pro

* **Model**: DeepSeek-V4-Pro-0813
* **Best for**: Hard multi-step tasks where you want the larger model
* **Context**: 1M tokens
* **Max Output**: 384K tokens
* **Off-peak**: $0.022 cache hit, $0.66 cache miss, $1.98 output
* **Peak**: $0.044 cache hit, $1.32 cache miss, $3.96 output

DeepSeek's own benchmarks put V4.1 Flash ahead of V4 Pro, so Flash is the better default for most work.

### Legacy names

`deepseek-v4-flash`, `deepseek-chat` and `deepseek-reasoner` are still accepted and resolve to `deepseek-flash` (chat = non-thinking, reasoner = thinking). DeepSeek retired the models behind them and serves those names with V4.1 Flash anyway, so this server sends `deepseek-flash` on the wire. `deepseek-chat` and `deepseek-reasoner` will be removed in the next major release. New setups should use `deepseek-flash` or `deepseek-v4-pro`.

## Configuration

The server is configured via environment variables. All settings except `DEEPSEEK_API_KEY` are optional.

| Variable | Default | Description |
|----------|---------|-------------|
| `DEEPSEEK_API_KEY` | (required) | Your DeepSeek API key |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | Custom API endpoint |
| `DEFAULT_MODEL` | `deepseek-flash` | Default model for requests. An unknown name falls back to `deepseek-flash` with a warning |
| `SHOW_COST_INFO` | `true` | Show cost info in responses |
| `REQUEST_TIMEOUT` | `60000` | How long DeepSeek may stay silent, in milliseconds, before the request is given up. An answer that keeps coming is never cut off, however long it takes |
| `MAX_RETRIES` | `2` | How often a failed request is repeated on the same model |
| `SKIP_CONNECTION_TEST` | `false` | Skip startup API connection test |
| `MAX_MESSAGE_LENGTH` | `100000` | Maximum message content length (characters) |
| `SESSION_TTL_MINUTES` | `30` | Session time-to-live in minutes. In HTTP mode also the time after which an idle client connection is closed |
| `MAX_SESSIONS` | `100` | Maximum number of concurrent sessions |
| `FALLBACK_ENABLED` | `true` | Enable automatic model fallback on errors |
| `CIRCUIT_BREAKER_THRESHOLD` | `5` | Consecutive failures before circuit opens |
| `CIRCUIT_BREAKER_RESET_TIMEOUT` | `30000` | Milliseconds before circuit half-opens |
| `MAX_SESSION_MESSAGES` | `200` | Max messages per session (sliding window) |
| `RESPONSE_SCHEMA_MAX_RETRIES` | `2` | Repair retries when a `response_schema` validation fails (0 disables) |
| `ENABLE_MULTIMODAL` | `false` | Enable image input. `deepseek-flash` is the model that can see |
| `TRANSPORT` | `stdio` | Transport mode: `stdio` or `http` |
| `HTTP_PORT` | `3000` | HTTP server port (when TRANSPORT=http) |
| `HTTP_HOST` | `127.0.0.1` | Bind address for HTTP transport. Loopback by default so a fresh run is not exposed. Set to `0.0.0.0` to accept remote connections (do this only with auth or a proxy in front) |
| `HTTP_AUTH_TOKEN` | _(unset)_ | When set, `/mcp` requires `Authorization: Bearer <token>`. `/health` stays open. Strongly recommended whenever the port is reachable beyond localhost |
| `HTTP_ALLOWED_HOSTS` | _(unset)_ | Comma-separated list of allowed `Host` headers for DNS rebinding protection when binding to `0.0.0.0` (e.g. `mcp.example.com,localhost`). The Docker image defaults it to `localhost,127.0.0.1,[::1]` |
| `HTTP_ALLOW_UNPROTECTED_BIND` | `false` | Set to `true` to bind `0.0.0.0` with neither `HTTP_ALLOWED_HOSTS` nor `HTTP_AUTH_TOKEN`. The server otherwise refuses to start in that combination |

Booleans take `true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off`. An empty variable counts as unset. A number that cannot be read, such as `60s`, stops the server with a message that names the variable.

**Example with custom config:**
```bash
claude mcp add -s user deepseek npx @arikusi/deepseek-mcp-server \
  -e DEEPSEEK_API_KEY=your-key \
  -e SHOW_COST_INFO=false \
  -e REQUEST_TIMEOUT=30000
```

## Development

### Project Structure

```
src/
├── index.ts               # Entry point: stdio or HTTP
├── app.ts                 # Puts a server together from the parts below
├── server.ts              # McpServer with name and version
├── config.ts              # Environment variables, validated with Zod
├── transport-http.ts      # Streamable HTTP on Express: auth, sessions, shutdown
├── tools/                 # deepseek_chat, deepseek_fim, deepseek_sessions
├── resources/             # deepseek://models, config, usage
├── prompts/               # 12 prompt templates
├── deepseek-client.ts     # Calls DeepSeek: circuit breaker and fallback
├── upstream-errors.ts     # Whose fault an error is, which decides about both
├── idle-timeout.ts        # Gives up on connections that go silent
├── session.ts             # In-memory conversations
├── json-output.ts         # JSON recovery, response_schema and repair retries
├── schema-validate.ts     # JSON Schema checks under a time limit
│
│   Shared with the worker, free of Node.js APIs:
├── models.ts              # Model names and limits
├── schemas.ts             # Tool parameters
├── tool-info.ts           # Tool titles, descriptions and hints
├── deepseek-request.ts    # Tool input to API request
├── deepseek-stream.ts     # API stream to one answer
├── cost.ts                # Prices, peak hours, cost of a request
└── format.ts              # The text a tool returns
worker/                    # Hosted BYOK endpoint on Cloudflare Workers
scripts/smoke.mjs          # Runs the built server as a process and checks it
```

### Building

```bash
npm run build
```

### Watch Mode (for development)

```bash
npm run watch
```

### Testing

```bash
# Run all tests
npm test

# Watch mode
npm run test:watch

# With coverage report
npm run test:coverage
```

Most of the behaviour is covered from the outside: `src/app.test.ts` and `src/http.test.ts` connect a real MCP client to the server and answer its requests from a fake DeepSeek on a local socket, and `worker/src/worker.test.ts` does the same for the worker.

### Testing Locally

```bash
# Set API key
export DEEPSEEK_API_KEY="your-key"

# Run the server
npm start
```

The server will start and wait for MCP client connections via stdio.

### Remote Endpoint (Hosted)

A hosted BYOK (Bring Your Own Key) endpoint is available at:

```
https://deepseek-mcp.tahirl.com/mcp
```

Send your DeepSeek API key as `Authorization: Bearer <key>`. The key is passed on to DeepSeek and stored nowhere. For each tool call the server logs the tool, the model, whether it worked and how long it took, never the key or any content. Powered by Cloudflare Workers.

> **Note:** Thinking mode can take minutes on hard questions, and some MCP clients give up on a tool call before that. When latency matters, stay with the default non-thinking mode. The local server sends progress notifications while it waits, which keeps clients that support them on the line.

```bash
# Test health
curl https://deepseek-mcp.tahirl.com/health

# Test MCP (requires auth)
curl -X POST https://deepseek-mcp.tahirl.com/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer YOUR_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

### HTTP Transport (Self-Hosted)

Run your own HTTP endpoint:

```bash
TRANSPORT=http HTTP_PORT=3000 DEEPSEEK_API_KEY=your-key node dist/index.js
```

Test the health endpoint:
```bash
curl http://localhost:3000/health
```

The MCP endpoint is available at `/mcp` (Streamable HTTP protocol) and takes request bodies up to 4 MB. A client that has been idle for `SESSION_TTL_MINUTES` is disconnected and gets a 404 on its next request, which tells MCP clients to connect again. On SIGTERM the server stops taking connections and gives running calls 8 seconds to finish.

**Securing the endpoint (read before exposing it).** In self-hosted HTTP mode the
server holds your `DEEPSEEK_API_KEY` and uses it for every `deepseek_chat` call.
Anyone who can reach `POST /mcp` can invoke tools and spend that key, so the
endpoint must not sit open on a public interface. The defaults are built around
this:

1. `HTTP_HOST` defaults to `127.0.0.1`, so a plain run only listens on loopback and the SDK's DNS rebinding protection is active. Nothing off the machine can reach it.
2. To accept remote connections, set `HTTP_HOST=0.0.0.0` **and** either `HTTP_AUTH_TOKEN` (so `/mcp` requires `Authorization: Bearer <token>`) or `HTTP_ALLOWED_HOSTS`. Binding `0.0.0.0` with neither turns the SDK's `Host`-header check off entirely, which leaves `/mcp` open to DNS rebinding from any web page you visit, so the server refuses to start rather than warn. `HTTP_ALLOW_UNPROTECTED_BIND=true` overrides the refusal if you really want an open endpoint.
3. For an internet-facing deployment, put an authenticating reverse proxy with TLS in front and set `HTTP_ALLOWED_HOSTS` to your real hostname(s).

```bash
# Exposed deployment with a bearer token
TRANSPORT=http HTTP_HOST=0.0.0.0 HTTP_PORT=3000 \
  HTTP_AUTH_TOKEN=$(openssl rand -hex 32) \
  HTTP_ALLOWED_HOSTS=mcp.example.com \
  DEEPSEEK_API_KEY=your-key node dist/index.js

# Calling it
curl -X POST http://mcp.example.com:3000/mcp \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

`HTTP_AUTH_TOKEN` is a static gateway token for the self-hosted endpoint and is
unrelated to your DeepSeek key. It is separate from the hosted BYOK endpoint
above, where clients pass their own DeepSeek key as the bearer.

**Session isolation (1.7.0+):** In HTTP transport each connected MCP session
gets its own `McpServer` instance and its own `SessionStore`. Conversation
history, session listings, and deletions are scoped to the MCP session that
created them, so one client cannot read, enumerate, or wipe another client's
sessions. STDIO transport is single-tenant by nature and unaffected.

### Docker

```bash
# Build
docker build -t deepseek-mcp-server .

# Run, reachable only from the host's loopback, with a bearer token
docker run -d -p 127.0.0.1:3000:3000 \
  -e DEEPSEEK_API_KEY=your-key \
  -e HTTP_AUTH_TOKEN=your-token \
  deepseek-mcp-server

# Or use docker-compose
DEEPSEEK_API_KEY=your-key HTTP_AUTH_TOKEN=your-token docker compose up -d
```

Compose also reads these two, and any other setting, from a `.env` file. [`.env.example`](.env.example) lists them all.

The image runs HTTP transport on port 3000 with a health check. Inside the
container it binds `0.0.0.0` (required for the port mapping to work), so control
exposure at the publish layer: the example above and the bundled
`docker-compose.yml` publish to `127.0.0.1` only.

Publishing on loopback is not on its own enough, because DNS rebinding targets
the loopback address your own browser can already reach. The image therefore
ships `HTTP_ALLOWED_HOSTS=localhost,127.0.0.1,[::1]`, which keeps the `Host`
check installed. Publishing under a real hostname? Add it to that list, or every
request carrying it gets a 403. Publishing on a public interface? Set
`HTTP_AUTH_TOKEN` as well.

## Troubleshooting

### "DEEPSEEK_API_KEY is required"

**Option 1: Use the correct installation command**
```bash
# Make sure to include -e flag with your API key
claude mcp add deepseek npx @arikusi/deepseek-mcp-server -e DEEPSEEK_API_KEY=your-key-here
```

**Option 2: Manually edit the config file**

If you already installed without the API key, edit your config file:

1. **For Claude Code**: Open `~/.claude.json` (Windows: `C:\Users\USERNAME\.claude.json`)
2. Find the `"mcpServers"` section under your project path
3. Add the `env` field with your API key:
```json
"deepseek": {
  "type": "stdio",
  "command": "npx",
  "args": ["@arikusi/deepseek-mcp-server"],
  "env": {
    "DEEPSEEK_API_KEY": "your-api-key-here"
  }
}
```
4. Save and restart Claude Code

### "Failed to connect to DeepSeek API"

1. Check your API key is valid
2. Verify you have internet connection
3. Check DeepSeek API status at [https://status.deepseek.com](https://status.deepseek.com)

### Server not appearing in your MCP client

1. Verify the path to `dist/index.js` is correct
2. Make sure you ran `npm run build`
3. Check your MCP client's logs for errors
4. Restart your MCP client completely

### Permission Denied on macOS/Linux

Make the file executable:

```bash
chmod +x dist/index.js
```

## Contributing

Contributions are welcome! Please read our [Contributing Guidelines](CONTRIBUTING.md) before submitting PRs.

### Reporting Issues

Found a bug or have a feature request? Please [open an issue](https://github.com/arikusi/deepseek-mcp-server/issues/new/choose) using our templates.

### Development

```bash
# Clone the repo
git clone https://github.com/arikusi/deepseek-mcp-server.git
cd deepseek-mcp-server

# Install dependencies
npm install

# Build in watch mode
npm run watch

# Run tests
npm test

# Type-check, tests included
npm run lint
```

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for version history and updates.

## License

MIT License - see [LICENSE](LICENSE) file for details

## Support

* [Documentation](https://github.com/arikusi/deepseek-mcp-server#readme)
* [Bug Reports](https://github.com/arikusi/deepseek-mcp-server/issues)
* [Discussions](https://github.com/arikusi/deepseek-mcp-server/discussions)
* Contact: [GitHub Issues](https://github.com/arikusi/deepseek-mcp-server/issues)

## Resources

* [DeepSeek Platform](https://platform.deepseek.com) - Get your API key
* [Model Context Protocol](https://modelcontextprotocol.io) - MCP specification
* [DeepSeek API Documentation](https://api-docs.deepseek.com) - API reference

## Acknowledgments

* Built with [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk)
* Uses [OpenAI SDK](https://github.com/openai/openai-node) for API compatibility
* Created for the MCP community

---

**Made by [@arikusi](https://github.com/arikusi)**

An independent, community-maintained MCP server for the DeepSeek API.
