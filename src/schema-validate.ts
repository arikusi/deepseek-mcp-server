/**
 * Validates the model's JSON against a caller-supplied JSON Schema.
 *
 * Compiling and running such a schema means executing caller-supplied regular
 * expressions, and one like `^(a+)+$` can block the event loop for minutes. Every
 * Ajv call therefore runs under a hard time limit that V8 enforces from outside,
 * whatever the pattern looks like. Screening the patterns instead was tried and
 * dropped: it missed Unicode patterns and refused ordinary e-mail ones.
 */

import vm from 'node:vm';
import { Ajv, type Options, type ValidateFunction } from 'ajv';
import { Ajv2019 } from 'ajv/dist/2019.js';
import { Ajv2020 } from 'ajv/dist/2020.js';

/**
 * Compiling takes a while for a large schema or on a small machine, and runs none
 * of the caller's patterns. Checking runs them, and is fast unless one of them is
 * out of hand.
 */
const COMPILE_LIMIT_MS = 3000;
const CHECK_LIMIT_MS = 1000;

/** Compiled validators kept around, oldest dropped first */
const CACHE_SIZE = 100;

/** Longer schemas are compiled every time, so that the cache stays small */
const MAX_CACHED_SCHEMA_LENGTH = 64 * 1024;

/** The error goes to the model and is paid for, so it lists only so much */
const MAX_REPORTED_ERRORS = 20;
const MAX_ERROR_LENGTH = 2000;

// allErrors so the repair message lists every problem at once; strict:false so
// keywords and formats Ajv does not recognise don't make a schema invalid.
const AJV_OPTIONS: Options = { allErrors: true, strict: false, logger: false };

/** Compiled validators keyed by the schema's JSON string. */
const validatorCache = new Map<string, ValidateFunction>();

export interface SchemaValidationResult {
  /** Whether the value satisfies the schema */
  valid: boolean;
  /** Human-readable validation error (present only when !valid) */
  error?: string;
}

/**
 * Thrown when the supplied response_schema itself cannot be used, as opposed to
 * the model producing output that does not match it.
 */
export class InvalidSchemaError extends Error {
  constructor(message: string) {
    super(`Invalid response_schema: ${message}`);
    this.name = 'InvalidSchemaError';
  }
}

const sandbox: { task?: () => unknown } = {};
const context = vm.createContext(sandbox);
const runTask = new vm.Script('task()');

/** Run synchronous code, interrupting it (regex matching included) at the limit */
function withTimeLimit<T>(limitMs: number, timeoutMessage: string, task: () => T): T {
  sandbox.task = task;
  try {
    return runTask.runInContext(context, { timeout: limitMs }) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new InvalidSchemaError(timeoutMessage);
    }
    throw error;
  } finally {
    sandbox.task = undefined;
  }
}

/** Keywords draft-07 does not know and would ignore without a word */
const NEWER_KEYWORDS =
  /"(?:prefixItems|unevaluated(?:Items|Properties)|dependent(?:Schemas|Required)|(?:min|max)Contains|\$dynamicRef)":/;

/**
 * Compile a schema with the dialect it declares, or else the one its keywords
 * need. Each gets its own Ajv, so an `$id` neither clashes with nor can be
 * referenced from another caller's schema.
 */
function compile(schema: Record<string, unknown>, key: string): ValidateFunction {
  // $async is an Ajv extension that makes the validator return a promise. Every
  // answer would pass, and the rejection of a wrong one would end the process.
  const { $schema, $async: _async, ...rest } = schema;
  const dialect =
    typeof $schema === 'string' ? $schema : NEWER_KEYWORDS.test(key) ? '2020-12' : '';
  const AjvClass = dialect.includes('2020-12')
    ? Ajv2020
    : dialect.includes('2019-09')
      ? Ajv2019
      : Ajv;
  return new AjvClass(AJV_OPTIONS).compile(rest);
}

/**
 * Compile (and cache) the validator for a schema. Call it before spending money
 * on a request whose answer the schema could never check.
 * Throws InvalidSchemaError if the schema cannot be compiled.
 */
export function prepareSchema(schema: Record<string, unknown>): ValidateFunction {
  const key = JSON.stringify(schema);
  const cached = validatorCache.get(key);
  if (cached) return cached;

  let validator: ValidateFunction;
  try {
    validator = withTimeLimit(
      COMPILE_LIMIT_MS,
      `compiling it took longer than ${COMPILE_LIMIT_MS} ms, use a smaller one`,
      () => compile(schema, key)
    );
  } catch (error) {
    if (error instanceof InvalidSchemaError) throw error;
    throw new InvalidSchemaError(error instanceof Error ? error.message : String(error));
  }

  if (key.length > MAX_CACHED_SCHEMA_LENGTH) return validator;
  if (validatorCache.size >= CACHE_SIZE) {
    const oldest = validatorCache.keys().next();
    if (!oldest.done) validatorCache.delete(oldest.value);
  }
  validatorCache.set(key, validator);
  return validator;
}

/**
 * Validate a parsed value against a JSON Schema.
 * Throws InvalidSchemaError if the schema is malformed or too slow to run.
 */
export function validateAgainstSchema(
  value: unknown,
  schema: Record<string, unknown>
): SchemaValidationResult {
  const validate = prepareSchema(schema);
  const valid = withTimeLimit(
    CHECK_LIMIT_MS,
    `checking the answer took longer than ${CHECK_LIMIT_MS} ms. A regex pattern in it probably backtracks catastrophically (ReDoS), use a simpler one`,
    () => validate(value)
  );
  if (valid === true) return { valid: true };

  const errors = validate.errors ?? [];
  let error = errors
    .slice(0, MAX_REPORTED_ERRORS)
    .map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`.trim())
    .join('; ')
    .slice(0, MAX_ERROR_LENGTH);
  const omitted = errors.length - MAX_REPORTED_ERRORS;
  if (omitted > 0) error += `; and ${omitted} more`;

  return { valid: false, error: error || 'value does not match schema' };
}
