/**
 * Zod schemas for the tools' input. The Cloudflare Worker builds its tools from
 * the same shapes, so a parameter is described once.
 */

import { z } from 'zod';
import {
  DEFAULT_MODEL,
  FIM_MAX_TOKENS,
  MAX_OUTPUT_TOKENS,
  MODEL_IDS,
  type DeepSeekModel,
} from './models.js';

// ─── Messages ───────────────────────────────────────────────────

export const ContentPartSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('image_url'),
    image_url: z.object({
      url: z.string(),
      detail: z.enum(['auto', 'low', 'high']).optional(),
    }),
  }),
]);

export const ContentSchema = z.union([
  z.string(),
  z.array(ContentPartSchema).min(1),
]);

export const ToolCallSchema = z.object({
  id: z.string(),
  type: z.literal('function'),
  function: z.object({
    name: z.string(),
    arguments: z.string(),
  }),
});

/** A message with plain text content, which is all the worker takes */
export const TextMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  // null is what OpenAI-style histories carry on a turn that only called tools
  content: z.string().nullable(),
  tool_call_id: z.string().optional(),
  tool_calls: z.array(ToolCallSchema).optional(),
  reasoning_content: z.string().optional(),
});

export const ExtendedMessageSchema = TextMessageSchema.extend({
  content: ContentSchema.nullable(),
});

const MESSAGE_FIELDS =
  'Each message has role (system/user/assistant/tool) and content. Tool messages require tool_call_id, ' +
  'and the assistant message before them must carry the tool_calls it answered with ' +
  '(plus its reasoning_content, if it had any).';

// ─── Function calling ───────────────────────────────────────────

export const ToolDefinitionSchema = z.object({
  type: z.literal('function'),
  function: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    strict: z.boolean().optional(),
  }),
});

export const ToolChoiceSchema = z.union([
  z.enum(['auto', 'none', 'required']),
  z.object({
    type: z.literal('function'),
    function: z.object({
      name: z.string().min(1),
    }),
  }),
]);

// ─── Thinking ───────────────────────────────────────────────────

export const ThinkingSchema = z
  .object({ type: z.enum(['enabled', 'disabled']) })
  .optional();

export const ReasoningEffortSchema = z.enum(['low', 'high', 'max']).optional();

// ─── Tool inputs ────────────────────────────────────────────────

const LEGACY_NAMES =
  'Legacy names (still accepted, prefer deepseek-flash): deepseek-v4-flash -> deepseek-flash, ' +
  'deepseek-chat -> deepseek-flash non-thinking, deepseek-reasoner -> deepseek-flash thinking.';

/** deepseek_chat parameters that both servers offer */
export function chatToolShape(defaultModel: DeepSeekModel = DEFAULT_MODEL) {
  return {
    messages: z
      .array(TextMessageSchema)
      .min(1)
      .describe(`Conversation messages. ${MESSAGE_FIELDS}`),
    model: z
      .enum(MODEL_IDS)
      .default(defaultModel)
      .describe(
        `Model to use (default: ${defaultModel}). deepseek-flash (V4.1 Flash, fast/economical) or deepseek-v4-pro (V4 Pro), both 1M context, up to 384K output. ` +
          `Non-thinking by default for speed; pass thinking:{type:"enabled"} to reason. ${LEGACY_NAMES}`
      ),
    temperature: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe('Sampling temperature (0-2). Higher = more random. Default: 1.0. Ignored when thinking mode is enabled.'),
    max_tokens: z
      .number()
      .int()
      .min(1)
      .max(MAX_OUTPUT_TOKENS)
      .optional()
      .describe(
        `Maximum tokens to generate, up to ${MAX_OUTPUT_TOKENS}. When omitted, DeepSeek stops at 8K tokens, 64K in thinking mode or 128K at reasoning_effort "max".`
      ),
    stream: z
      .boolean()
      .optional()
      .default(false)
      .describe('Has no effect, kept for compatibility. Answers are always streamed from DeepSeek and returned once complete.'),
    tools: z
      .array(ToolDefinitionSchema)
      .max(128)
      .optional()
      .describe(
        'Array of tool definitions for function calling. Each tool has type "function" and a function object with name, description, and parameters (JSON Schema).'
      ),
    tool_choice: ToolChoiceSchema.optional().describe(
      'Controls which tool the model calls. "auto" (default), "none", "required", or {type:"function",function:{name:"..."}}'
    ),
    thinking: ThinkingSchema.describe(
      'Toggle chain-of-thought thinking mode. Use {type: "enabled"} to reason, {type: "disabled"} for a fast direct answer (the default here). When enabled, temperature is ignored.'
    ),
    reasoning_effort: ReasoningEffortSchema.describe(
      'Reasoning effort while thinking mode is active: "low" (fewer reasoning tokens), "high" (default) or "max". Only applies when thinking is enabled.'
    ),
    json_mode: z
      .boolean()
      .optional()
      .describe(
        'Enable JSON output mode. The model will output valid JSON. Include the word "json" in your prompt for best results. Supported by both models.'
      ),
  };
}

/** deepseek_chat parameters of the npm server, which can also keep state */
export function serverChatToolShape(defaultModel: DeepSeekModel = DEFAULT_MODEL) {
  return {
    ...chatToolShape(defaultModel),
    messages: z
      .array(ExtendedMessageSchema)
      .min(1)
      .describe(
        `Array of conversation messages. ${MESSAGE_FIELDS} Content is a string, or an array of content parts for multimodal input.`
      ),
    response_schema: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'JSON Schema to validate the model output against. Implies JSON output mode. The server validates the parsed result and, on failure, issues up to RESPONSE_SCHEMA_MAX_RETRIES repair retries (feeding the validation error back). The returned content is the first schema-valid object, or the last attempt with schema.valid=false and schema.error set. Not applied when the model answers with a function call.'
      ),
    // Models tend to fill optional strings with "", which means no session
    session_id: z
      .string()
      .optional()
      .describe(
        'Session ID for multi-turn conversations. When provided, previous messages from this session are prepended to the current messages. ' +
          'If the session does not exist, it is created automatically. Omit for stateless single-turn requests.'
      ),
  };
}

export const ChatInputWithToolsSchema = z.object(serverChatToolShape());
export type ChatToolInput = z.infer<typeof ChatInputWithToolsSchema>;

/** deepseek_fim parameters */
export function fimToolShape(defaultModel: DeepSeekModel = DEFAULT_MODEL) {
  return {
    prompt: z
      .string()
      .min(1)
      .describe(
        'The prefix text that comes before the content to generate. Required. For code completion, this is the code up to the cursor.'
      ),
    suffix: z
      .string()
      .optional()
      .describe(
        'Optional suffix text that comes after the content to generate. The model fills the gap between prompt and suffix.'
      ),
    model: z
      .enum(MODEL_IDS)
      .default(defaultModel)
      .describe(
        `Model to use (default: ${defaultModel}). deepseek-flash (V4.1 Flash, fast/economical) or deepseek-v4-pro (V4 Pro). ` +
          'Legacy names deepseek-v4-flash / deepseek-chat / deepseek-reasoner are still accepted and resolve to deepseek-flash. FIM is always non-thinking.'
      ),
    max_tokens: z
      .number()
      .int()
      .min(1)
      .max(FIM_MAX_TOKENS)
      .optional()
      .describe(
        `Maximum tokens to generate. FIM completions are capped at ${FIM_MAX_TOKENS} tokens by the API.`
      ),
    temperature: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe('Sampling temperature (0-2). Higher = more random. Default: 1.0.'),
    stop: z
      .union([z.string(), z.array(z.string()).max(16)])
      .optional()
      .describe(
        'Optional stop sequence(s). Generation stops when any is produced. A single string or an array of up to 16 strings.'
      ),
  };
}

export const FimInputSchema = z.object(fimToolShape());
export type FimToolInput = z.infer<typeof FimInputSchema>;
