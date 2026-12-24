/**
 * Custom Error Classes
 * Structured error hierarchy for DeepSeek MCP Server
 */

/**
 * Base error class for all DeepSeek MCP errors
 */
export class BaseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = this.constructor.name;
  }
}

/**
 * Configuration validation error
 * Thrown when config validation fails (replaces process.exit)
 */
export class ConfigError extends BaseError {
  public readonly issues: Array<{ path: string; message: string }>;

  constructor(
    message: string,
    issues: Array<{ path: string; message: string }> = [],
    options?: ErrorOptions
  ) {
    super(message, options);
    this.issues = issues;
  }
}

/**
 * DeepSeek API error
 * Wraps errors from the DeepSeek/OpenAI API
 */
export class ApiError extends BaseError {
  public readonly statusCode?: number;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options?: ErrorOptions & { statusCode?: number; retryable?: boolean }
  ) {
    super(message, options);
    this.statusCode = options?.statusCode;
    this.retryable = options?.retryable ?? false;
  }
}

/**
 * All fallback models exhausted
 */
export class FallbackExhaustedError extends ApiError {
  public readonly attemptedModels: string[];

  constructor(
    message: string,
    attemptedModels: string[],
    options?: ErrorOptions
  ) {
    super(message, { ...options, retryable: false });
    this.attemptedModels = attemptedModels;
  }
}

/**
 * Circuit breaker is open — fast-fail
 */
export class CircuitBreakerOpenError extends BaseError {
  constructor(message: string = 'Circuit breaker is open — requests are being rejected', options?: ErrorOptions) {
    super(message, options);
  }
}
