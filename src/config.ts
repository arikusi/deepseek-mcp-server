/**
 * Centralized Configuration
 * Loads and validates configuration from environment variables
 */

import { z } from 'zod';
import { ConfigError } from './errors.js';
import { DEFAULT_MODEL, MODEL_IDS, isKnownModel } from './models.js';

const ConfigSchema = z.object({
  apiKey: z.string().min(1, 'DEEPSEEK_API_KEY is required'),
  baseUrl: z.string().url().default('https://api.deepseek.com'),
  showCostInfo: z.boolean().default(true),
  requestTimeout: z.number().positive().default(60000),
  maxRetries: z.number().int().min(0).max(10).default(2),
  skipConnectionTest: z.boolean().default(false),
  maxMessageLength: z.number().positive().default(100_000),
  sessionTtlMinutes: z.number().positive().default(30),
  maxSessions: z.number().positive().default(100),
  fallbackEnabled: z.boolean().default(true),
  defaultModel: z.enum(MODEL_IDS).default(DEFAULT_MODEL),
  circuitBreakerThreshold: z.number().positive().default(5),
  circuitBreakerResetTimeout: z.number().positive().default(30000),
  maxSessionMessages: z.number().int().positive().default(200),
  enableMultimodal: z.boolean().default(false),
  // Max server-side repair retries when a response_schema validation fails.
  // Set to 0 for a strictly deterministic single call (no extra API round-trips).
  responseSchemaMaxRetries: z.number().int().min(0).max(5).default(2),
  transport: z.enum(['stdio', 'http']).default('stdio'),
  httpPort: z.number().int().positive().max(65535).default(3000),
  httpHost: z.string().min(1).default('127.0.0.1'),
  httpAuthToken: z.string().min(1).optional(),
  httpAllowedHosts: z.array(z.string().min(1)).optional(),
  // Escape hatch for binding a wildcard address with no Host allowlist and no
  // bearer token. Off by default: that combination is unsafe (see
  // startHttpTransport), so an operator has to ask for it explicitly.
  httpAllowUnprotectedBind: z.boolean().default(false),
});

export type Config = z.infer<typeof ConfigSchema>;

let cachedConfig: Config | null = null;

/** An unset or empty variable means "use the default" */
function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/**
 * Numbers have to be numbers all the way through. "60s" used to be read as 60,
 * which set a 60 ms timeout. Anything unreadable becomes NaN, and the schema
 * rejects that by name.
 */
function envNumber(name: string): number | undefined {
  const value = env(name);
  return value === undefined ? undefined : Number(value);
}

function envBoolean(name: string): boolean | undefined {
  const value = env(name)?.toLowerCase();
  if (value === undefined) return undefined;
  if (['true', '1', 'yes', 'on'].includes(value)) return true;
  if (['false', '0', 'no', 'off'].includes(value)) return false;
  console.error(`[DeepSeek MCP] Warning: ${name}="${value}" is not true or false, using the default`);
  return undefined;
}

function envModel(): string | undefined {
  const value = env('DEFAULT_MODEL');
  if (value === undefined || isKnownModel(value)) return value;
  console.error(
    `[DeepSeek MCP] Warning: DEFAULT_MODEL="${value}" is not a known model, using ${DEFAULT_MODEL}. Known models: ${MODEL_IDS.join(', ')}`
  );
  return undefined;
}

/** Which variable each setting comes from, so errors can name it */
const ENV_NAMES: Partial<Record<keyof Config, string>> = {
  apiKey: 'DEEPSEEK_API_KEY',
  baseUrl: 'DEEPSEEK_BASE_URL',
  requestTimeout: 'REQUEST_TIMEOUT',
  maxRetries: 'MAX_RETRIES',
  maxMessageLength: 'MAX_MESSAGE_LENGTH',
  sessionTtlMinutes: 'SESSION_TTL_MINUTES',
  maxSessions: 'MAX_SESSIONS',
  circuitBreakerThreshold: 'CIRCUIT_BREAKER_THRESHOLD',
  circuitBreakerResetTimeout: 'CIRCUIT_BREAKER_RESET_TIMEOUT',
  maxSessionMessages: 'MAX_SESSION_MESSAGES',
  responseSchemaMaxRetries: 'RESPONSE_SCHEMA_MAX_RETRIES',
  transport: 'TRANSPORT',
  httpPort: 'HTTP_PORT',
};

/**
 * Load configuration from environment variables.
 * Validates with Zod and caches the result.
 * Throws ConfigError if validation fails.
 */
export function loadConfig(): Config {
  const allowedHosts = env('HTTP_ALLOWED_HOSTS')
    ?.split(',')
    .map((host) => host.trim())
    .filter(Boolean);

  const raw = {
    apiKey: env('DEEPSEEK_API_KEY') ?? '',
    baseUrl: env('DEEPSEEK_BASE_URL'),
    showCostInfo: envBoolean('SHOW_COST_INFO'),
    requestTimeout: envNumber('REQUEST_TIMEOUT'),
    maxRetries: envNumber('MAX_RETRIES'),
    skipConnectionTest: envBoolean('SKIP_CONNECTION_TEST'),
    maxMessageLength: envNumber('MAX_MESSAGE_LENGTH'),
    sessionTtlMinutes: envNumber('SESSION_TTL_MINUTES'),
    maxSessions: envNumber('MAX_SESSIONS'),
    fallbackEnabled: envBoolean('FALLBACK_ENABLED'),
    defaultModel: envModel(),
    circuitBreakerThreshold: envNumber('CIRCUIT_BREAKER_THRESHOLD'),
    circuitBreakerResetTimeout: envNumber('CIRCUIT_BREAKER_RESET_TIMEOUT'),
    maxSessionMessages: envNumber('MAX_SESSION_MESSAGES'),
    enableMultimodal: envBoolean('ENABLE_MULTIMODAL'),
    responseSchemaMaxRetries: envNumber('RESPONSE_SCHEMA_MAX_RETRIES'),
    transport: env('TRANSPORT'),
    httpPort: envNumber('HTTP_PORT'),
    httpHost: env('HTTP_HOST'),
    httpAuthToken: env('HTTP_AUTH_TOKEN'),
    httpAllowedHosts: allowedHosts,
    // Deliberately strict: only the exact word opts out of a safety check
    httpAllowUnprotectedBind: process.env.HTTP_ALLOW_UNPROTECTED_BIND === 'true',
  };

  const result = ConfigSchema.safeParse(raw);

  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: ENV_NAMES[issue.path[0] as keyof Config] ?? issue.path.join('.'),
      message: issue.message,
    }));

    const hint = !raw.apiKey
      ? '\nPlease set your DeepSeek API key:\n  export DEEPSEEK_API_KEY="your-api-key-here"'
      : '';

    throw new ConfigError(
      `Configuration validation failed${hint}`,
      issues
    );
  }

  cachedConfig = result.data;
  return cachedConfig;
}

/**
 * Get the cached configuration.
 * Throws if loadConfig() hasn't been called yet.
 */
export function getConfig(): Config {
  if (!cachedConfig) {
    throw new Error('Config not loaded. Call loadConfig() first.');
  }
  return cachedConfig;
}

/**
 * Reset cached configuration (for testing).
 */
export function resetConfig(): void {
  cachedConfig = null;
}
