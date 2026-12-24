# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.6.0] - 2026-12-25

Function calling works past its first round, sessions keep what they need, and answers that failed are no longer returned as if they had not. The npm server and the hosted worker now share the code that talks to DeepSeek, so a fix in one is a fix in both.

### Security
* **`response_schema` could still be used to block the server (ReDoS).** Regex patterns were screened before use, but the screening missed some that backtrack catastrophically, for example `^(\p{L}+)+$`: a string of 31 letters kept the process busy for over a minute. Whoever can call the tool chooses the schema, so on a shared HTTP deployment one client could stop the server for all. Compiling a schema (3 s) and checking an answer against it (1 s) now run under time limits that V8 enforces from outside. `redos-detector` is gone. The hosted worker has no `response_schema` and was not affected.
* **A `response_schema` with `"$async": true` could end the process.** Ajv reads that keyword as a request for a validator that returns a promise. Every answer was reported as valid, and one that was not ended the server for all its clients. The keyword is ignored now.
* HTTP mode checks the bearer token before it reads the request body. It used to parse the body first.
* `cross-spawn` 7.1.2 in the worker's lock file and `hono` 4.13.28 in both (upstream, transitive). Neither affected code is used here.

### Fixed
* **Function calling stopped after the first round.** `tool_calls` and `reasoning_content` were dropped from assistant messages, so sending a tool result back failed with a 400 from DeepSeek: "Messages with role 'tool' must be a response to a preceding message with 'tool_calls'". This affected stateless calls on both servers, and sessions as well, because they did not store the calls either.
* **Sessions.** The system prompt was the first thing to be dropped when a session reached `MAX_SESSION_MESSAGES`, and the history could then start with a tool result that had lost its call. A failed request left its question behind without an answer. An expired session came back with its old history when its ID was used again. Two calls at once on one session could be recorded in an order the API rejects from then on, they take turns now. A function call that is never answered no longer blocks the session.
* **A mistake in a request was treated as an outage.** Whether to try the other model was decided by looking for numbers such as 502 in the error text, and every error counted towards the circuit breaker, so five bad requests in a row shut out good ones for 30 seconds. The kind of error decides now. A bad request, a wrong key or an empty balance is reported once, without a second request to the other model.
* **Broken answers looked complete.** A stream that ended early or carried an error event was returned as a normal answer. It is an error now, or a case for the fallback model. An answer cut off at the token limit says so in the text and not only in `finish_reason`.
* Requests with images could fall back to `deepseek-v4-pro`, which accepts images but cannot see them and answered regardless. They stay on `deepseek-flash`.
* `response_schema` refused ordinary e-mail patterns and any schema that declares the 2020-12 or 2019-09 dialect, including the ones Zod 4 generates. Two schemas with the same `$id` collided. A function call was treated as failed JSON and paid for again. An invalid schema was only noticed after the answer had been paid for. Keywords such as `prefixItems` were ignored without a word when the schema declared no dialect.
* JSON recovery took the first bracket in the text for the answer, so "as noted in [1]" could win over the object after it. The largest complete value wins.
* Cancelling a call in the client now cancels the request to DeepSeek. It used to run on and be billed.
* `REQUEST_TIMEOUT=60s` was read as 60 milliseconds. A number that cannot be read now stops the server with a message that names the variable. Empty variables count as unset, and an unknown `DEFAULT_MODEL` falls back to `deepseek-flash` with a warning instead of failing every call.
* HTTP mode: request bodies over 100 KB were refused, the limit is 4 MB now. An unknown or expired session gets a 404, which tells clients to connect again, where it used to be a 400. Connections of clients that went away were kept forever and are now closed after `SESSION_TTL_MINUTES`. A port that is already taken ends the process with an error.
* Starting the server no longer waits for the connection test, so a slow network cannot make the client give up on it.
* Chinese public holidays are priced off-peak, as DeepSeek bills them. The 2027 calendar is included.
* With repair retries, the text showed the cost of the last attempt only. It shows the sum.
* Hosted worker: a fully cached prompt was priced as uncached, the last line of a stream could get lost, `strict` was removed from tool definitions, and browsers were not allowed to send `Mcp-Protocol-Version`.

### Added
* Assistant messages accept `tool_calls`, `reasoning_content` and `content: null`, the way OpenAI-style histories carry them.
* Progress notifications every 10 seconds during long calls, for clients that ask for them.
* `fallback` in the output of `deepseek_fim`.
* SIGTERM lets running HTTP calls finish, for up to 8 seconds.
* The hosted worker logs one line per tool call with tool, model, outcome and duration. It never logs keys or content.

### Changed
* **`REQUEST_TIMEOUT` limits silence, not the length of an answer.** Requests are always streamed from DeepSeek, so a long answer that keeps coming is not cut off. If you had raised it for long answers, the default is enough. The `stream` parameter has no effect any more.
* `max_tokens` goes up to 393216, which is what the API accepts.
* Costs below one cent are shown with six decimals.
* `server.json` lists the hosted endpoint as a remote, where MCP clients look for it.
* The Dockerfile's settings are unchanged, but `docker-compose.yml` now passes `HTTP_AUTH_TOKEN` on. The line was commented out, so the command in the README started a server without authentication. The compose file publishes on loopback only.
* `express` is a direct dependency. It was already installed through the MCP SDK.

## [2.5.1] - 2026-11-25

2.5.0 was merged and deployed to the hosted worker on 2026-10-28, but it was never tagged or published to npm. 2.5.1 is the first npm release that carries it, so anyone on npm moves straight from 2.4.0 to 2.5.1 and gets the 2.5.0 entry below as well.

### Security
- `hono` 4.13.18 (upstream, transitive through the MCP SDK). Fixes GHSA-4m76-xfj5-7975 (`mount()` path forwarding past scoped middleware), GHSA-h7mg-cq63-vhpq (RegExpRouter skipping wildcard middleware), GHSA-46wx-v44x-9hh2 (`csrf()` and `text/ping`), GHSA-4h7h-rv7c-7m2v (`validator('form')` and multipart) and GHSA-3gg2-335m-rxc6 (`css` helper escaping). Neither the npm server nor the worker imports hono or uses any of these helpers, so none of them was reachable here; they are patched all the same.
- `@hono/node-server` 2.1.8 (upstream, transitive). Fixes GHSA-jpvv-r467-5p4w (backslash parsed as a path separator) and GHSA-qv5m-9pm6-hqp3 (unhandled `ECONNRESET` during a WebSocket upgrade). This server serves no static files and opens no WebSockets.

### Fixed
- **The hosted worker never reported `finish_reason`.** The worker streams from DeepSeek internally and reads `finish_reason` while accumulating chunks, but it looked for it on the delta, where it never is. The final chunk carries it on the choice next to a non-empty `delta`, so the value was skipped and every response came back with `finish_reason: ""`. Clients therefore could not tell a complete answer from one cut off at `max_tokens`, or notice that the model stopped to call a tool. Present since the worker switched to internal streaming. Checked against the live API for `stop`, `length` and `tool_calls`. The npm server was not affected.

### Changed
- `openai` 7.52. On the dev side: `vitest` and `@vitest/coverage-v8` 5.1, `@types/node` 26.6.6, and wrangler 4.165 for the worker.
- `LAUNCHGUIDE.md` still described 2.0-era defaults (`deepseek-v4-flash`, `deepseek-chat` versus `deepseek-reasoner`) and left out `deepseek_fim` and `response_schema`. It now matches the README.

## [2.5.0] - 2026-10-28

### Security
- **zod 4.6.7 (GHSA-mrhx-c7xc-m3w5, high, upstream).** zod before 4.6.6 could run out of memory while validating oversized constrained collections, and every tool call goes through zod. The advisory came out on 2026-10-01, so 2.4.0 shipped with it. The 20,000 element cap from 2.4.0 limited how big one call could get; the patched zod is the actual fix. Dependabot never opened an alert for this one or for the next; `npm audit` found both.
- **body-parser 2.4.0 (GHSA-27r3-jxmh-p828, high, upstream).** A compressed request body followed by trailing bytes could tie up the process. The npm server's HTTP mode reaches body-parser through the SDK's express app. stdio mode and the hosted worker never parse bodies with it.
- Transitive moderate fixes: `qs` 6.17.0, `fast-uri` 3.1.9 (two advisories), `ip-address` 10.7.5. On the worker's dev side, wrangler 4.154 brings a patched `undici` and `miniflare`.
- Dependency floors raised. `package.json` still asked for `@modelcontextprotocol/sdk ^1.29.0`, but the 2.4.0 tool input cap depends on `maxToolInputElements`, which only exists from SDK 1.32. An install that resolved an older SDK would have dropped the cap without any error. The floors are now sdk `^1.32.2`, zod `^4.6.7` and openai `^7.45.1`.

### Added
- `reasoning_effort` accepts `"low"` on both the npm server and the worker. DeepSeek's `/models` endpoint now lists low, high and max for `deepseek-flash` and `deepseek-v4-pro`. The API's parser takes a few more names, but only the advertised three are exposed.

## [2.4.0] - 2026-10-23

### Security
- **Tool arguments are now capped at 20,000 elements (GHSA-46jr-4wx8-v453, high, upstream).** In MCP SDK versions before 1.32.0, one HTTP request inside the 4 MiB body limit could make the server count and validate array elements and object keys until the heap ran out. SDK 1.32 adds a `maxToolInputElements` option to fix it, but leaves it off by default, so the SDK bump alone would have closed the Dependabot alert without closing the hole. Both the npm server and the hosted worker now set it. The worker was the exposed surface: it accepts any bearer string and passes the body to the SDK, and `deepseek_chat` takes `messages`, `tools` and `response_schema`, the kind of input the advisory describes. A call over the cap now returns an `isError` result before anything reaches DeepSeek. The 4 MiB body limit is unchanged on purpose, since a 1M-token context makes multi-megabyte prompts legitimate.
- `@modelcontextprotocol/sdk` updated to 1.32. The other SDK advisories in this range (experimental tasks, OAuth client, bearer auth, cross-origin redirects) cover code paths this server does not use. Transitive updates: `proxy-addr` 2.0.8, `hono` 4.13.13, `ip-address` 10.7.2, and on the dev side `vite`, `source-map-js`, `undici` and `sharp`. The `proxy-addr` and `hono` advisories need `trust proxy`, `serveStatic` or `hono/jsx`, none of which this server uses, and the dev-side ones never ship in the package; they are patched all the same.

### Changed
- **Default model is now `deepseek-flash`.** DeepSeek renamed its Flash model on 2026-09-10; `deepseek-flash` is served by DeepSeek-V4.1-Flash-1017 since 2026-10-17. It was not in our model enum, so the name DeepSeek tells people to use could not be selected. `deepseek-v4-flash` is now a legacy name next to `deepseek-chat` and `deepseek-reasoner`. All three are still accepted and sent to the API as `deepseek-flash`, which is what DeepSeek serves them with anyway. A saved `DEFAULT_MODEL=deepseek-v4-flash` keeps working. `deepseek-v4-pro` is unchanged.
- **Costs are priced at the peak or off-peak rate.** DeepSeek bills 01:00-04:00 and 06:00-10:00 UTC on weekdays at twice the off-peak rate. The reported cost now uses the rate in force when the request ran, and both tools report it as `pricing_tier` (in `structuredContent.request` for `deepseek_chat`). The `deepseek://models` resource lists both tiers. Chinese public holidays bill off-peak and are not modelled.
- `vitest` 5.

### Fixed
- **The pricing table was two reprices out of date (#81).** DeepSeek repriced on 2026-08-16 and again on 2026-09-10, and the table still had the 2.0.0 numbers. Flash output was reported at $0.28 per 1M tokens against a real $0.60 off-peak and $1.20 peak; v4-pro cache hits at $0.003625 against $0.022. The table now matches DeepSeek's pricing page as of 2026-10-23. Reported by @xyzs996, who also proposed the tier design.
- The API answers every Flash request with `"model": "deepseek-flash"`, which is what the cost lookup receives. Since September that name had no entry, so every Flash cost went through the default entry. It now has one.

## [2.3.0] - 2026-09-05

### Security
- **DNS rebinding against the shipped Docker packaging (high).** The MCP SDK installs Host-header validation only for loopback bind addresses, or when an explicit `allowedHosts` list is passed; for `0.0.0.0` it warns and installs nothing. Our own packaging landed exactly there: the `Dockerfile` sets `HTTP_HOST=0.0.0.0` unconditionally, because a container has to bind all interfaces for a published port to work, and the bundled `docker-compose.yml` set neither `HTTP_ALLOWED_HOSTS` nor `HTTP_AUTH_TOKEN`. Running our own compose file unedited therefore started the server with no Host check and no credential, leaving `/mcp` reachable by any web page the operator visited, through DNS rebinding, with `DEEPSEEK_API_KEY` applied to every call. Publishing the port on `127.0.0.1` did not prevent it: rebinding targets the loopback address the victim's own browser already reaches. `startHttpTransport` now refuses to start on a wildcard bind when neither `HTTP_ALLOWED_HOSTS` nor `HTTP_AUTH_TOKEN` is set, naming both remedies in the error, and the image ships `HTTP_ALLOWED_HOSTS=localhost,127.0.0.1,[::1]` so the ordinary `docker compose up` path keeps working with the check installed. `HTTP_ALLOW_UNPROTECTED_BIND=true` is the explicit opt-out. Reported by @avishaigonen-pluto and @yotampe-pluto. Tracked as GHSA-pf89-39r3-75vq.
- **`response_schema` ReDoS guard bypassed through `$ref` (high).** The 2.2.0 guard screens every schema regex with `redos-detector` before Ajv compiles it, but the walk stopped at `MAX_SCHEMA_DEPTH` and returned silently, while `getValidator` still compiled the schema in full. The depth bound was therefore not a defence but a bypass primitive: a catastrophic-backtracking pattern parked below the cutoff and reached from a shallow `$ref` was compiled into a live `RegExp` the screen had never seen, and a short non-matching model response then blocked the event loop, stalling every session in the process rather than just the caller's. The bound is now fail-closed: a schema that cannot be screened in full is rejected as a caller error. Reported by @TrashSquid. Tracked as GHSA-x8gc-v7v9-72wv.

### Changed
- **Minimum Node.js is now 22.** Node 20 reached end of life on 2026-04-30, so `engines` had been advertising an unsupported runtime. The Docker image builds on `node:22-alpine`, and CI covers 22.x, 24.x and 26.x.
- `openai` updated to 7.x. Its only breaking change is that same Node 22 floor; the API surface this server uses is unchanged.

### Fixed
- **The Docker `HEALTHCHECK` never passed.** It probed `http://localhost:3000/health`, but `localhost` resolves to `::1` first in that image while the server binds `0.0.0.0`, which is IPv4 only, so every probe got `ECONNREFUSED` and every container reported unhealthy. It now addresses `127.0.0.1`. Found while verifying the bind fix, and confirmed to predate it.
- `cost_comparison` restated the DeepSeek per-token rates as literals inside the prompt body, a second copy of the pricing table that nothing kept in sync and that had already drifted. It now reads the live pricing table. The competitor figures beside it are no longer hardcoded either.
- README and llms-full.txt claimed 280 tests and ~89% line coverage, and the TypeScript badge still said 6.0. The Smithery badge image had been returning HTTP 500 and was removed; the Smithery listing itself is healthy and stays linked in prose.

## [2.2.1] - 2026-08-13

### Changed
- **`deepseek-chat` and `deepseek-reasoner` are now marked deprecated.** DeepSeek retired those model names in its own API on 2026-07-24. This server keeps accepting them and resolves them to `deepseek-v4-flash` before the request goes out, so existing configs and `DEFAULT_MODEL` settings keep working unchanged. What changed is the labelling: tool and parameter descriptions, the `deepseek://models` resource, README and the llms.txt files now call them deprecated and slated for removal in the next major release. Prefer `deepseek-v4-flash` or `deepseek-v4-pro`.
- All 11 prompt templates now request `deepseek-v4-flash` with `thinking: {type: "enabled"}` instead of the `deepseek-reasoner` alias. Same model, same reasoning, spelled the way that survives the alias removal.
- `@modelcontextprotocol/sdk` updated to 1.30.0.

### Fixed
- Fallback documentation in README and llms-full.txt described a `deepseek-chat` to `deepseek-reasoner` fallback that has not existed since 2.0.0. The real order is `deepseek-v4-flash` to `deepseek-v4-pro`, with the aliases falling back to `deepseek-v4-pro`.

### Security
- Transitive dependency patches pulled in through the MCP SDK: `ip-address` 10.4.0 (SSRF and trust-boundary bypass via leading-zero octets, CIDR suffixes and IPv4-mapped IPv6 addresses), `fast-uri` 3.1.5 (host confusion via backslash authority introducer), `hono` 4.13.1 (cross-user data disclosure through `memo()`, CORS ReDoS, Language middleware DoS, Proxy Helper header leak) and `@hono/node-server` 1.19.17 (path traversal in `serve-static` on Windows). These reach the server only through the SDK's HTTP transport; the stdio path never touched them.

## [2.2.0] - 2026-07-05

### Added
- **`response_schema` on `deepseek_chat`: server-side JSON Schema validation with repair retries.** Pass a JSON Schema and the server validates the model's parsed output against it, issuing up to `RESPONSE_SCHEMA_MAX_RETRIES` repair retries (default 2; set 0 for a strictly deterministic single call) that feed the validation error back to the model. Returns the first schema-valid object, or the last attempt with `structuredContent.schema = {valid:false, attempts, error}` — violations surface as `valid:false` rather than silently coercing a wrong answer. Implies JSON output. Adds `ajv` as a dependency.
- **Self-contained per-request usage/cost.** `structuredContent.request` now carries `model`, `finish_reason`, token counts, `cache_hit_tokens` / `cache_miss_tokens`, and `cost_usd` in one object — no more reassembling scattered fields or double-parsing a stringified blob out of the human-readable text. Tokens and cost both aggregate across any repair attempts (top-level `usage` still reflects the final API response).
- **Audit fields.** `structuredContent.effective` = `{model, thinking, temperature}` (what was actually sent after alias/thinking resolution); `request.wire_model` (resolved model actually called), `request.thinking`, `request.temperature`, and `request.fallback_used`; plus a top-level `fallback` object and a "Fallback:" line in the text output when a circuit-breaker model fallback fires — so a silent fallback to a different model is visible to callers instead of undetected.
- `RESPONSE_SCHEMA_MAX_RETRIES` environment configuration for the repair-retry bound.

### Fixed
- **`json_mode` + `thinking` returning unparseable content.** Under thinking mode the reply could arrive fenced (` ```json `), prefixed with chain-of-thought, or with trailing text, breaking `JSON.parse`. When JSON output is requested, `structuredContent.content` is now deterministically recovered (de-fence + first balanced JSON value, with no extra API call, preserving temp=0 reproducibility); unrecoverable content preserves the raw text and sets `json_parse_error`.

### Security
- **ReDoS guard on `response_schema` regex patterns.** A caller-supplied schema is compiled by Ajv into native `RegExp` objects, so a `pattern` (or `patternProperties` key) prone to catastrophic backtracking, e.g. `^(a+)+$`, tested against a non-matching string could block the event loop for minutes and stall the whole server on a single request. Every regex in the schema is now screened with `redos-detector` before compilation; an unsafe pattern is refused up front as an `InvalidSchemaError` (a caller error) instead of running. Linear-time patterns are unaffected. Adds `redos-detector` as a dependency.

## [2.1.0] - 2026-07-01

### Added
- **`deepseek_fim` tool: Fill-in-the-Middle completion.** Provide a `prompt` (prefix) and an optional `suffix`; the model completes the text in between. Built for code completion and content infilling. Runs against DeepSeek's Beta completions endpoint in non-thinking mode, with output capped at 4096 tokens. Supports `model`, `max_tokens`, `temperature`, and `stop`, with the same cache-aware cost tracking as `deepseek_chat`. On the npm/stdio server it also reuses the circuit breaker and model fallback (v4-flash <-> v4-pro). The `deepseek-chat` / `deepseek-reasoner` aliases resolve to v4-flash since FIM has no thinking mode.
- `deepseek_fim` is available on both the npm/stdio server and the hosted worker endpoint (`deepseek-mcp.tahirl.com`), which was bumped to 2.1.0 in step.
- `fim` capability listed on both models in the `deepseek://models` resource.

## [2.0.0] - 2026-06-22

### Changed
- **DeepSeek V4 migration.** `deepseek-v4-flash` (new default) and `deepseek-v4-pro` are now the primary models, both with 1M context and up to 384K output tokens. `deepseek-chat` and `deepseek-reasoner` are kept as backward-compatible aliases that resolve to `deepseek-v4-flash` (chat maps to non-thinking, reasoner to thinking). The DeepSeek API retires those two names on 2026-07-24, so the server translates them before sending the request.
- **Default model is now `deepseek-v4-flash`** (was `deepseek-chat`). Direct v4 calls default to non-thinking for fast responses; enable reasoning with `thinking: {type: "enabled"}` or the `deepseek-reasoner` alias. The V4 API defaults thinking to enabled, so the server now always sends an explicit thinking flag.
- V4 pricing per 1M tokens: v4-flash `$0.0028` cache hit / `$0.14` cache miss / `$0.28` output; v4-pro `$0.003625` / `$0.435` / `$0.87`.
- `max_tokens` upper bound raised to 384000.
- Model fallback now pairs `deepseek-v4-flash` with `deepseek-v4-pro`.
- The hosted worker endpoint (`deepseek-mcp.tahirl.com`) was migrated to V4 as well.

### Added
- `reasoning_effort` parameter (`high` / `max`) for thinking mode.

### Fixed
- Declared `cost_usd` and `routed_from` in the `deepseek_chat` output schema. Strict MCP clients rejected every response under the SDK 1.29 structured-content validation because these fields were returned but not declared.

### Removed
- Stopped sending `frequency_penalty` / `presence_penalty`, which the V4 API deprecated and ignores.

## [1.8.0] - 2026-06-14

### Security
- **Missing authentication on the self-hosted HTTP endpoint.** In HTTP transport mode the server holds your `DEEPSEEK_API_KEY` and uses it for every `deepseek_chat` call, yet `POST /mcp` had no authentication and the server bound to `0.0.0.0`, so any client that could reach the port could initialize a session, enumerate tools, and invoke them. The defaults now bind to loopback and an optional bearer token guards the endpoint. Reported independently. Tracked as CVE-2026-55605 (GHSA-72f3-6w86-7rv3).

### Changed
- HTTP transport now binds to `127.0.0.1` by default (configurable via `HTTP_HOST`). The SDK's DNS rebinding protection is active on loopback. Binding to `0.0.0.0` without a token prints a startup security warning.
- `docker-compose.yml` publishes the port to `127.0.0.1` only, and the README's `docker run` example does the same.
- **Minimum Node.js is now 20.** Node 18 reached end of life in April 2025 and the test toolchain (vitest 4) no longer runs on it. The published package follows suit (`engines.node` is `>=20.0.0`); CI tests on Node 20, 22, and 24.

### Added
- `HTTP_AUTH_TOKEN`: when set, `POST/GET/DELETE /mcp` require `Authorization: Bearer <token>` (constant-time comparison). `/health` stays open for probes.
- `HTTP_ALLOWED_HOSTS`: comma-separated allowed `Host` headers, keeping DNS rebinding protection when binding to `0.0.0.0`.
- `SECURITY.md` with the disclosure policy and self-hosted HTTP hardening guidance.
- Auth and host-binding tests (`src/transport-auth.test.ts`).

### Fixed
- Bumped `@modelcontextprotocol/sdk` to 1.29.0 and `vitest`/`@vitest/coverage-v8` to 4.1.8, clearing all transitive `npm audit` advisories (13 to 0).

## [1.7.0] - 2026-04-22

### Security
- **Cross-session data exposure in HTTP transport (high severity).** The `SessionStore` was a process-wide singleton shared across all connected HTTP clients. In HTTP transport mode, any client that provided another client's `session_id` to `deepseek_chat` would read that client's conversation history. The `deepseek_sessions` tool compounded this by letting any client enumerate all active session IDs (`list`), delete any session (`delete`), or wipe every tenant's sessions at once (`clear`). STDIO transport was unaffected because each STDIO client runs its own server process. Tracked as CVE-2026-55604 (GHSA-fh3r-g96v-f578).

### Changed
- **BREAKING (HTTP transport only).** Each HTTP session now gets an isolated `SessionStore` instance. Conversation history, session listings, and session deletion are scoped to the HTTP session that created them. Clients on the same server no longer share session state.
- `SessionStore` is no longer a singleton. `SessionStore.getInstance()` and `SessionStore.resetInstance()` have been removed. Construct instances with `new SessionStore()` and pass them explicitly to `registerChatTool`, `registerSessionsTool`, and `registerAllTools`.
- `UsageTracker.getStats().activeSessions` is wired to the STDIO store via `UsageTracker.setSessionSource()`. In HTTP transport it reports `0` by design — a process-wide count across isolated stores would be both meaningless and a minor cross-tenant information leak.

### Added
- `SessionStore` isolation tests: independent instances, no shared state, no cross-store effects on `clear`/`delete`/`list`.
- HTTP transport integration test (`src/transport-isolation.test.ts`) proving each `serverFactory` invocation produces a fresh store and that user-supplied `session_id` collisions across HTTP sessions do not merge data.

## [1.6.0] - 2026-03-17

### Added
- Transparent reasoner routing: all `deepseek-reasoner` requests are now routed through `deepseek-chat` + thinking mode for full feature support including function calling
- Model-aware parameter filtering prevents sending unsupported sampling params to thinking mode

### Fixed
- Function calling now works with `deepseek-reasoner` (via transparent routing to `deepseek-chat` + thinking)
- Sampling parameters (temperature, top_p, frequency_penalty, presence_penalty) properly filtered for reasoning requests
- Thinking parameter now passed as top-level property instead of extra_body (OpenAI SDK v6 compatibility)
- Corrected model capabilities in `deepseek://models` resource

### Changed
- `deepseek-reasoner` capability list updated: added `function_calling`, removed `thinking_mode`
- Both `deepseek-chat` and `deepseek-reasoner` run DeepSeek V3.2. The reasoner model is now transparently handled as `deepseek-chat` with `thinking: {type: "enabled"}`, which provides identical reasoning behavior plus function calling support

## [1.5.2] - 2026-03-11

### Fixed
- Worker hang on non-POST requests to `/mcp` endpoint. External GET requests caused the stateless MCP transport to hang indefinitely, triggering Cloudflare Worker "code hung" errors. Now returns 405 for non-POST methods.

### Changed
- Worker VERSION synced to 1.5.2
- Added `websiteUrl` to server.json

## [1.5.1] - 2026-03-09

### Fixed
- Update `@modelcontextprotocol/sdk` to ^1.27.1 to patch cross-client data leak vulnerability (CVE-2026-25536)
- Update `wrangler` to ^4.71.0 to patch OS command injection vulnerability (CVE-2026-0933)

### Changed
- Circuit breaker is now per-model instead of shared across all models. If one model becomes unhealthy, the other remains available independently.

## [1.5.0] - 2026-03-07

### Added
- **Remote Endpoint**: Hosted BYOK (Bring Your Own Key) endpoint at `https://deepseek-mcp.tahirl.com/mcp`. Users send their own DeepSeek API key as Bearer token — no server-side key stored.
- **Cloudflare Worker**: Stateless MCP server on Cloudflare Workers edge network. Zero cold start, global distribution, free tier (100K requests/day).
- **Remote Quick Start**: Claude Code, Cursor, Windsurf can connect to the remote endpoint with `--transport http` — no npm install or Node.js required.

### Changed
- README restructured: Remote (no install) as primary quick start, local stdio as secondary.
- server.json: Added streamableHttp transport package for remote endpoint.
- llms.txt/llms-full.txt: Updated with remote endpoint documentation.

## [1.4.3] - 2026-03-07

### Fixed
- **MCP Registry**: Shortened server.json description to meet 100-char limit

## [1.4.2] - 2026-03-07

### Added
- **Streamable HTTP Transport**: New `TRANSPORT=http` mode with Express-based Streamable HTTP server. Per-session McpServer instances with shared DeepSeekClient. Supports POST/GET/DELETE on `/mcp` endpoint and SSE streaming.
- **Health Endpoint**: `GET /health` returns server status, version, uptime, and transport type.
- **Docker Support**: Multi-stage `Dockerfile`, `docker-compose.yml`, and `.dockerignore` for containerized deployment. Default transport is HTTP in Docker.
- **Docker CI**: GitHub Actions job for Docker build smoke test with health endpoint verification.
- **New Config Variables**: `TRANSPORT` (stdio|http, default: stdio), `HTTP_PORT` (default: 3000).
- **253 Tests**: Up from 241, with 12 new tests covering HTTP transport endpoints, config transport/port parsing, and session lifecycle.

### Changed
- Entry point (`index.ts`) now branches on `config.transport` — stdio (default) or HTTP mode.
- CI dist check includes `transport-http.js`.

## [1.4.1] - 2026-03-07

### Added
- **MCP Registry**: `mcpName` for official MCP Registry (registry.modelcontextprotocol.io) publishing
- **Glama Registry**: `glama.json` for glama.ai server listing
- **Smithery Compatibility**: CJS bundler fallback in `server.ts`, `createSandboxServer()` export

### Changed
- **server.json**: Updated to official MCP Registry schema format
- **README**: Added Glama badge

## [1.4.0] - 2026-03-07

### Added
- **Model-Aware Pricing**: `MODEL_PRICING` map with per-model pricing, `getPricing(model?)` helper. `calculateCost()` now accepts optional `model` parameter for accurate per-model cost calculation.
- **Multimodal Content Types**: `TextContentPart`, `ImageContentPart`, `ContentPart` types. Message `content` now supports `string | ContentPart[]` (OpenAI-compatible format).
- **Multimodal Schema Validation**: `ContentPartSchema` (discriminated union), `ContentSchema`, `ExtendedMessageSchema` with array content support.
- **ENABLE_MULTIMODAL Config**: Feature flag (default: `false`) to enable multimodal input. Rejects array content when disabled with clear error message.
- **getTextContent() Helper**: Extracts text from `string | ContentPart[]` for validation and JSON mode checks.
- **MCP Registry Metadata**: `server.json` file for official MCP Registry submission with tools, resources, prompts, and configuration metadata.
- **241 Tests**: Up from 212, with 29 new tests covering model-aware pricing, multimodal schemas, content part validation, getTextContent, multimodal guard, and array content validation.

### Changed
- **Flexible Fallback Chain**: `FALLBACK_ORDER` (Record<string, string[]>) replaces `FALLBACK_MODEL` — supports 3+ model fallback chains for future model additions.
- **Models Resource**: `buildModelsData()` now uses `getPricing()` from cost.ts instead of static pricing constants.
- **Tool Handler**: `calculateCost()` now receives `response.model` for model-aware pricing. `validateMessageLength` uses `getTextContent()` for multimodal content.
- **Config Resource**: Exposes `enableMultimodal` field.

## [1.3.3] - 2026-03-07

### Added
- **Streaming Fallback Tests**: 4 new tests covering streaming fallback success, both-models-fail, non-retryable skip, and disabled fallback scenarios
- **Configurable Circuit Breaker**: `CIRCUIT_BREAKER_THRESHOLD` (default: 5) and `CIRCUIT_BREAKER_RESET_TIMEOUT` (default: 30000ms) environment variables
- **Session Message Limit**: `MAX_SESSION_MESSAGES` (default: 200) environment variable prevents unbounded memory growth with sliding window eviction
- **212 Tests**: Up from 208, covering streaming fallback edge cases

### Fixed
- **Session Tool Calls**: `ChatMessage` interface now includes `tool_calls` field — multi-turn function calling no longer loses tool context between requests
- **Default Model Config**: `DEFAULT_MODEL` env variable now correctly applies to the `deepseek_chat` tool schema default value
- **Double Config Load**: Removed redundant `loadConfig()` call in `index.ts` — config is now loaded once and retrieved with `getConfig()`
- **Circuit Breaker Hardcoded Params**: Circuit breaker threshold and reset timeout are now read from config instead of being hardcoded (5, 30000)
- **Config Resource**: `deepseek://config` resource now exposes `circuitBreakerThreshold`, `circuitBreakerResetTimeout`, and `maxSessionMessages` fields

## [1.3.2] - 2026-03-06

### Changed
- **OpenAI SDK v6**: Upgraded from v4.104.0 to v6.27.0. No breaking changes for our usage — `chat.completions.create()` API unchanged.
- **Zod v4**: Upgraded from v3.25.76 to v4.3.6. Fixed `z.record()` call for v4 compatibility.
- **New Config**: `DEFAULT_MODEL` env variable (default: `deepseek-chat`) for configurable default model.
- **Keywords**: Added `gemini-cli`, `mcp-server` to npm package keywords.

## [1.3.1] - 2026-03-06

### Added
- **Test Coverage**: `deepseek_sessions` tool tests (8 tests, 0% → 90%+ coverage)
- **Test Coverage**: Tool registration aggregator tests (2 tests)
- **208 Tests**: Up from 198, covering session tool actions and tool registration

### Fixed
- **Security**: Updated transitive dependencies via `npm audit fix` — resolved 5 vulnerabilities (3 high) in hono, @hono/node-server, rollup, ajv, qs

## [1.3.0] - 2026-03-04

### Added
- **Multi-Turn Sessions**: `session_id` parameter on `deepseek_chat` for multi-turn conversations. Session history is stored in memory and automatically prepended to requests. Sessions have configurable TTL and max count.
- **Session Management Tool**: `deepseek_sessions` tool with `list`, `delete`, and `clear` actions for managing active sessions.
- **Circuit Breaker**: Protects against cascading API failures. After 5 consecutive failures, fast-fails for 30 seconds, then probes for recovery.
- **Model Fallback**: Automatic fallback between `deepseek-chat` and `deepseek-reasoner` on retryable errors (429, 503, timeout). Configurable via `FALLBACK_ENABLED`.
- **MCP Resources**: 3 read-only resources following MCP Resources spec:
  - `deepseek://models`: Model list with capabilities, context limits, and pricing
  - `deepseek://config`: Current server configuration (API key masked)
  - `deepseek://usage`: Real-time usage statistics (requests, tokens, costs, sessions)
- **Usage Tracker**: Global usage statistics tracking across all requests.
- **New Error Classes**: `FallbackExhaustedError`, `CircuitBreakerOpenError` for resilience error handling.
- **New Config**: `SESSION_TTL_MINUTES` (default: 30), `MAX_SESSIONS` (default: 100), `FALLBACK_ENABLED` (default: true).
- **198 Tests**: Up from 150, covering sessions, circuit breaker, fallback, and MCP resources.

### Changed
- `deepseek-client.ts` now wraps API calls in circuit breaker and supports automatic model fallback.
- `deepseek_chat` tool description updated to mention sessions, fallback, and circuit breaker.
- `tools/index.ts` now registers both `deepseek_chat` and `deepseek_sessions` tools.
- `index.ts` now registers MCP resources via `registerAllResources()`.

## [1.2.0] - 2026-02-26

### Added
- **Thinking Mode**: Enable thinking on deepseek-chat with `thinking: {type: "enabled"}` parameter. Automatically filters incompatible params (temperature, top_p, etc.) with logged warnings.
- **JSON Output Mode**: Structured JSON responses with `json_mode: true`. Supported by both models. Warns if "json" word missing from prompt.
- **Cache-Aware Cost Tracking**: V3.2 API returns `prompt_cache_hit_tokens` and `prompt_cache_miss_tokens`. Cost display now shows cache hit ratio and savings.
- **CostBreakdown Interface**: `calculateCost()` returns structured `{inputCost, outputCost, totalCost, cacheHitRatio?, cacheSavings?}` instead of flat number.

### Changed
- **DeepSeek V3.2 Pricing**: Unified pricing for both models — cache hit $0.028/1M, cache miss $0.28/1M, output $0.42/1M (replaces old per-model pricing).
- **max_tokens Limit**: Updated from 32768 to 65536 (reasoner max). Model-specific warnings: deepseek-chat warns above 8192, deepseek-reasoner warns above 65536.
- **Tool Description**: Updated to mention V3.2, thinking mode, JSON mode, and cache-aware cost tracking.
- **150 Tests**: Up from 126, covering thinking mode, JSON mode, cache tokens, and cost breakdown.

### Fixed
- **Incorrect Cost Reports**: Old flat pricing ($0.14/$0.28 chat, $0.55/$2.19 reasoner) replaced with accurate V3.2 unified pricing.

## [1.1.1] - 2026-02-11

### Added
- **Custom Error Classes** (`src/errors.ts`): `BaseError`, `ConfigError`, `ApiError`, `RateLimitError`, `AuthenticationError`, `ValidationError`, `ConnectionError` with error cause chaining
- **DeepSeek Type Extensions** (`src/types.ts`): `DeepSeekRawResponse`, `DeepSeekStreamChunk`, `DeepSeekStreamDelta` types and `hasReasoningContent()`, `getErrorMessage()` type guards
- **Message Content Length Limit**: `MAX_MESSAGE_LENGTH` config (default: 100K chars) prevents excessive API costs
- **Optional Connection Test**: `SKIP_CONNECTION_TEST=true` env skips startup API call for faster boot
- **AI Discoverability**: `llms.txt` and `llms-full.txt` for LLM/AI agent consumption
- **New Tests**: 126 tests (up from 85) covering errors, server factory, tool handlers, prompt registration

### Changed
- **Modular Architecture**: Monolithic `index.ts` (783 lines) split into focused modules:
  - `src/server.ts`: McpServer factory with auto-version from package.json
  - `src/tools/deepseek-chat.ts`: Tool handler (extracted from index.ts)
  - `src/tools/index.ts`: Tool registration aggregator
  - `src/prompts/core.ts`: 5 core reasoning prompts
  - `src/prompts/advanced.ts`: 5 advanced prompts
  - `src/prompts/function-calling.ts`: 2 function calling prompts
  - `src/prompts/index.ts`: Prompt registration aggregator
  - `src/index.ts`: Slim bootstrap (~80 lines)
- **DRY Refactoring** (`deepseek-client.ts`): Extracted `buildRequestParams()` and `wrapError()` methods (eliminated code duplication)
- **Type Safety**: Replaced 16 `any` casts with proper DeepSeek type extensions and type guards (`error: unknown` pattern)
- **Config**: `process.exit(1)` replaced with `throw ConfigError` for testability
- **Version**: Single source of truth from `package.json` via `createRequire` (no more manual sync)

### Fixed
- **Security**: Updated `@modelcontextprotocol/sdk` to fix cross-client data leak (GHSA-345p-7cg4-v4c7)
- **Security**: Fixed `hono` transitive dependency vulnerabilities (XSS, cache deception, IP spoofing)
- CI dist check updated for new file structure

## [1.1.0] - 2026-02-10

### Added
- **Function Calling Support**: Full OpenAI-compatible function calling via `tools` and `tool_choice` parameters
  - Define up to 128 tool definitions with JSON Schema parameters
  - Control tool behavior with `tool_choice`: auto, none, required, or specific function
  - Tool call results formatted in response with call IDs and arguments
  - Streaming + function calling works together (delta accumulation)
  - `tool` message role for sending tool results back
- **Centralized Config System** (`src/config.ts`)
  - Zod-validated configuration from environment variables
  - `DEEPSEEK_BASE_URL`: Custom API endpoint (default: `https://api.deepseek.com`)
  - `SHOW_COST_INFO`: Toggle cost display in responses (default: true)
  - `REQUEST_TIMEOUT`: API request timeout in ms (default: 60000)
  - `MAX_RETRIES`: Maximum API retry count (default: 2)
- **Test Suite**: 85 tests with Vitest
  - Config, Cost, Schemas, Client, and Function Calling tests
  - 80%+ code coverage with v8 provider
  - `npm test`, `npm run test:watch`, `npm run test:coverage` scripts
- **2 New Prompt Templates** (total: 12)
  - `function_call_debug`: Debug function calling issues
  - `create_function_schema`: Generate JSON Schema from natural language
- CI coverage job in GitHub Actions

### Changed
- **Project Structure**: Modularized codebase
  - `src/config.ts`: Centralized configuration
  - `src/cost.ts`: Cost calculation (extracted from index.ts)
  - `src/schemas.ts`: Zod validation schemas (extracted from index.ts)
- `DeepSeekClient` constructor now uses centralized config (no manual apiKey passing)
- Server version bumped to 1.1.0
- Updated `deepseek_chat` tool description to mention function calling

## [1.0.3] - 2025-02-07

### Added
- Cost tracking for API requests
  - Automatic cost calculation based on token usage
  - USD cost included in response output
  - Cost data available in `structuredContent.cost_usd`
- 10 MCP prompt templates for common reasoning tasks
  - `debug_with_reasoning`: Debug code with step-by-step analysis
  - `code_review_deep`: Comprehensive code review
  - `research_synthesis`: Research and synthesize information
  - `strategic_planning`: Create strategic plans with reasoning
  - `explain_like_im_five`: Explain complex topics simply
  - `mathematical_proof`: Prove mathematical statements
  - `argument_validation`: Analyze arguments for logical fallacies
  - `creative_ideation`: Generate creative ideas with feasibility analysis
  - `cost_comparison`: Compare LLM costs
  - `pair_programming`: Interactive coding assistant
- Enhanced response format with request information section
  - Token breakdown (prompt + completion)
  - Model name
  - Cost in USD

### Changed
- Updated DeepSeek Reasoner pricing to current rates ($0.55/$2.19 per 1M tokens)

## [1.0.0] - 2025-01-13

### Added
- Initial release of DeepSeek MCP Server
- Support for `deepseek-chat` model
- Support for `deepseek-reasoner` (R1) model with reasoning traces
- Streaming mode support
- Full TypeScript implementation with type safety
- OpenAI-compatible API client
- Comprehensive error handling
- MCP protocol compliance via stdio transport
- Tool: `deepseek_chat` for chat completions
- Environment variable configuration for API key
- Detailed documentation and examples
- MIT License

### Features
- **Models**:
  - deepseek-chat: Fast general-purpose model
  - deepseek-reasoner: Advanced reasoning with chain-of-thought
- **Parameters**:
  - temperature: Control randomness (0-2)
  - max_tokens: Limit response length
  - stream: Enable streaming mode
- **Output**:
  - Text content with formatting
  - Reasoning traces for R1 model
  - Token usage statistics
  - Structured response data

### Technical
- Built with @modelcontextprotocol/sdk v1.0.4
- Uses OpenAI SDK v4.77.3 for API compatibility
- Zod v3.24.1 for schema validation
- TypeScript v5.7.3
- Node.js 18+ required
- Stdio-based transport for process communication

## [0.1.0] - Development

### Added
- Initial project setup
- Basic MCP server structure
- DeepSeek API integration prototype

---

## Version History

- **1.5.2** (2026-03-11): Fix worker hang on non-POST /mcp requests, add registry badges
- **1.5.1** (2026-03-09): CVE patches, per-model circuit breaker
- **1.5.0** (2026-03-07): Cloudflare Workers remote endpoint (BYOK), deepseek-mcp.tahirl.com
- **1.4.3** (2026-03-07): MCP Registry description fix
- **1.4.2** (2026-03-07): Streamable HTTP transport, Docker support, health endpoint, 253 tests
- **1.4.1** (2026-03-07): MCP Registry, Glama registry, Smithery compatibility
- **1.4.0** (2026-03-07): Model-aware pricing, multimodal content types, flexible fallback chain, MCP Registry, 241 tests
- **1.3.3** (2026-03-07): Streaming fallback tests, session tool_calls fix, configurable circuit breaker, session message limit, 212 tests
- **1.3.2** (2026-03-06): OpenAI SDK v6, Zod v4, DEFAULT_MODEL config
- **1.3.1** (2026-03-06): Security fixes, session tool tests, 208 tests
- **1.3.0** (2026-03-04): Sessions, circuit breaker, model fallback, MCP resources, 198 tests
- **1.2.0** (2026-02-26): DeepSeek V3.2 support — thinking mode, JSON mode, cache-aware pricing, 150 tests
- **1.1.1** (2026-02-11): Modular architecture, type safety, security fixes, 126 tests
- **1.1.0** (2026-02-10): Function calling, config system, test suite
- **1.0.3** (2025-02-07): Cost tracking and prompt templates
- **1.0.0** (2025-01-13): Initial public release
- **0.1.0** (Development): Internal development version

## Links

- [npm package](https://www.npmjs.com/package/@arikusi/deepseek-mcp-server)
- [GitHub repository](https://github.com/arikusi/deepseek-mcp-server)
- [Issue tracker](https://github.com/arikusi/deepseek-mcp-server/issues)

[Unreleased]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.6.0...HEAD
[2.6.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.5.1...v2.6.0
[2.5.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.4.0...v2.5.1
[2.5.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.4.0...512f8cb
[2.4.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.8.0...v2.0.0
[1.8.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.5.2...v1.6.0
[1.5.2]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.4.3...v1.5.0
[1.4.3]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.3.3...v1.4.0
[1.3.3]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/arikusi/deepseek-mcp-server/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/arikusi/deepseek-mcp-server/releases/tag/v1.0.3
[1.0.0]: https://github.com/arikusi/deepseek-mcp-server/releases/tag/v1.0.0
[0.1.0]: https://github.com/arikusi/deepseek-mcp-server/releases/tag/v0.1.0
