/** Tool titles, descriptions and hints that both servers advertise. */

export const CHAT_TOOL = {
  name: 'deepseek_chat',
  title: 'DeepSeek Chat Completion',
  description:
    'Chat with DeepSeek models. deepseek-flash (V4.1 Flash, fast and economical) and deepseek-v4-pro (V4 Pro), ' +
    'both 1M context with optional chain-of-thought thinking mode. deepseek-v4-flash, deepseek-chat and deepseek-reasoner are ' +
    'legacy names, still accepted for backward compatibility (they resolve to deepseek-flash); prefer deepseek-flash. ',
} as const;

export const FIM_TOOL = {
  name: 'deepseek_fim',
  title: 'DeepSeek FIM Completion',
  description:
    'Fill-in-the-Middle (FIM) completion with DeepSeek. Provide a prompt (prefix) and an optional suffix; ' +
    'the model completes the text in between. Ideal for code completion and content infilling. ' +
    'Runs in non-thinking mode on the Beta endpoint; output is capped at 4K tokens. ' +
    'The legacy names deepseek-v4-flash, deepseek-chat and deepseek-reasoner are still accepted and resolve to deepseek-flash (FIM has no thinking mode). ',
} as const;

/** Both tools only ask an outside API for text; they change nothing locally. */
export const COMPLETION_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

/**
 * Cap on array elements plus object members in one tools/call payload. The SDK
 * leaves this off by default, and without it a single request inside the body
 * size limit can exhaust the heap during argument validation
 * (GHSA-46jr-4wx8-v453). 20k leaves room for a long conversation history with
 * tool definitions and a response_schema, while staying far below what it takes
 * to hurt the process.
 */
export const MAX_TOOL_INPUT_ELEMENTS = 20_000;
