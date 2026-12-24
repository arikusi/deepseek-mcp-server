# Contributing to DeepSeek MCP Server

Thank you for your interest in contributing to DeepSeek MCP Server! This document provides guidelines for contributing to the project.

## Code of Conduct

Be respectful, inclusive, and professional in all interactions. We're here to build something useful for the community.

## How Can I Contribute?

### Reporting Bugs

Before creating bug reports, please check existing issues to avoid duplicates. When creating a bug report, include:

* **Clear title and description**
* **Steps to reproduce** the issue
* **Expected behavior** vs **actual behavior**
* **Environment details** (OS, Node version, package version)
* **Relevant logs or error messages**
* **Code samples** if applicable

Use the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md) when available.

### Suggesting Enhancements

Enhancement suggestions are welcome! Please include:

* **Clear title and description** of the enhancement
* **Use cases** - why would this be useful?
* **Expected behavior** - how should it work?
* **Alternative solutions** you've considered
* **Additional context** - mockups, examples, etc.

Use the [Feature Request template](.github/ISSUE_TEMPLATE/feature_request.md) when available.

### Pull Requests

1. **Fork the repository** and create your branch from `main`
2. **Make your changes** following our coding standards
3. **Test your changes** thoroughly
4. **Update documentation** if needed
5. **Write clear commit messages** (see guidelines below)
6. **Submit a pull request** with a clear description

#### Pull Request Guidelines

* **One feature/fix per PR** - keep PRs focused
* **Link related issues** using `Fixes #123` or `Relates to #456`
* **Include tests** for new functionality
* **Update CHANGELOG.md** under "Unreleased" section
* **Ensure CI passes** before requesting review
* **Respond to feedback** promptly and professionally

## Development Setup

### Prerequisites

* Node.js 22+
* Git
* TypeScript knowledge
* A DeepSeek API key for testing

### Setup Steps

```bash
# Clone your fork
git clone https://github.com/YOUR_USERNAME/deepseek-mcp-server.git
cd deepseek-mcp-server

# Install dependencies
npm install

# Build the project
npm run build

# Watch for changes (development)
npm run watch

# Run type checking
npm run lint
```

### Project Structure

The [README](README.md#project-structure) describes every module. Two things are easy to miss:

1. The Cloudflare Worker in `worker/` has its own `package.json` and is deployed to production on every merge to `main`. It imports the modules the README lists as shared, so those must not use Node.js APIs or read the configuration.
2. Tool parameters live in `src/schemas.ts` and prices in `src/cost.ts`, once for both servers.

## Coding Standards

### TypeScript

* Use **strict mode** - all types should be explicit
* Prefer **interfaces** over type aliases for object shapes
* Use **async/await** over raw promises
* Document complex functions with **JSDoc comments**
* Follow **functional programming** principles where appropriate

### Code Style

We use TypeScript's built-in formatter. Key points:

* **2 spaces** for indentation
* **Single quotes** for strings
* **Semicolons** required
* **Trailing commas** in multi-line structures
* **Meaningful variable names** - clarity over brevity

### Example

```typescript
/**
 * Creates a chat completion using DeepSeek API
 * @param params - Chat completion parameters
 * @returns Promise resolving to chat response
 */
async function createChatCompletion(
  params: ChatCompletionParams
): Promise<ChatCompletionResponse> {
  // Implementation
}
```

## Commit Message Guidelines

Write clear, concise commit messages that explain **what** changed and **why**.

### Format

```
<type>(<scope>): <subject>

<body>

<footer>
```

### Types

* `feat`: New feature
* `fix`: Bug fix
* `docs`: Documentation changes
* `style`: Code style changes (formatting, no logic change)
* `refactor`: Code refactoring
* `test`: Adding or updating tests
* `chore`: Maintenance tasks
* `perf`: Performance improvements

### Examples

```
feat(client): add streaming support for chat completions

Implements streaming mode using OpenAI SDK's streaming API.
Returns full response after all chunks are collected.

Closes #42
```

```
fix(server): handle empty API responses gracefully

Previously crashed when DeepSeek returned empty choices array.
Now returns appropriate error message to client.

Fixes #38
```

## Testing

Vitest runs the tests of the server and the worker:

```bash
npm test                        # everything, no API key needed
npx vitest run src/app.test.ts  # one file
npm run test:coverage
npm run lint                    # type-check, tests included
npm run build && node scripts/smoke.mjs
```

For the worker, run `npm ci`, `npm run typecheck` and `npx wrangler deploy --dry-run` in `worker/`.

### Writing Tests

Test behaviour from the MCP client's side where you can. `src/app.test.ts` has a real client, the real server and a fake DeepSeek (`src/testing/fake-deepseek.ts`) that you give the replies to:

```typescript
it('answers from the other model when DeepSeek is overloaded', async () => {
  await connect();
  api.reply(failure(503, 'overloaded'), answer('from pro'));
  const result = await chat({});
  expect(result.data.fallback).toMatchObject({ fallbackModel: 'deepseek-v4-pro' });
});
```

HTTP mode has the same setup in `src/http.test.ts`, the worker in `worker/src/worker.test.ts`. A bug fix comes with a test that fails without it.

## Documentation

Good documentation is crucial! When contributing:

* **Update README.md** if you change user-facing behavior
* **Update CHANGELOG.md** for all notable changes
* **Add JSDoc comments** for public APIs
* **Include code examples** where helpful
* **Keep it concise** but complete

## Release Process

(For maintainers)

1. Set the version in `package.json`, `server.json` and `worker/package.json`, and run `npm install --package-lock-only` in both folders. `src/release.test.ts` fails when one is missed.
2. Move the "Unreleased" entries in `CHANGELOG.md` under the new version, add its compare link, and bring `llms-full.txt` up to date.
3. Merge that to `main` through a pull request. The worker is live a few minutes later.
4. Create a GitHub release with the tag `vX.Y.Z`. The Publish workflow puts the package on npm, and the MCP Registry workflow follows it.

Every November China publishes the public holidays of the next year. They are billed off-peak and have to be added in `src/cost.ts`.

## Getting Help

* Read the [README](README.md)
* Check [existing issues](https://github.com/arikusi/deepseek-mcp-server/issues)
* Start a [discussion](https://github.com/arikusi/deepseek-mcp-server/discussions)
* Open a [new issue](https://github.com/arikusi/deepseek-mcp-server/issues/new)

## License

By contributing, you agree that your contributions will be licensed under the MIT License.

---

Thank you for contributing to DeepSeek MCP Server!
