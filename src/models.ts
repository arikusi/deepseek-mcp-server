/**
 * Model names and limits. Runtime-neutral: the Cloudflare Worker imports this
 * file too, so keep Node APIs and npm packages out of it.
 */

/**
 * Accepted model names. deepseek-flash and deepseek-v4-pro are the live API
 * models. The other three are legacy names that DeepSeek serves with
 * deepseek-flash; we translate them before sending, so they keep working here
 * whatever the API decides to do with them.
 */
export const MODEL_IDS = [
  'deepseek-flash',
  'deepseek-v4-pro',
  'deepseek-v4-flash',
  'deepseek-chat',
  'deepseek-reasoner',
] as const;

export type DeepSeekModel = (typeof MODEL_IDS)[number];

/** Names the API is actually called with */
export type WireModel = 'deepseek-flash' | 'deepseek-v4-pro';

export const DEFAULT_MODEL: DeepSeekModel = 'deepseek-flash';

/** Largest max_tokens the chat endpoint accepts (384K) */
export const MAX_OUTPUT_TOKENS = 393_216;

/** Largest max_tokens the FIM endpoint accepts */
export const FIM_MAX_TOKENS = 4096;

export function isKnownModel(name: string): name is DeepSeekModel {
  return (MODEL_IDS as readonly string[]).includes(name);
}

export function toWireModel(model: DeepSeekModel): WireModel {
  return model === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash';
}

/** True for the legacy names that are answered by deepseek-flash */
export function isLegacyModel(model: DeepSeekModel): boolean {
  return model !== toWireModel(model);
}
