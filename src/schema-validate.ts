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

/** Real schemas compile and run in a few milliseconds. */
const TIME_LIMIT_MS = 250;

/** Compiled validators kept around, oldest dropped first */
const CACHE_SIZE = 100;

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
function withTimeLimit<T>(task: () => T): T {
  sandbox.task = task;
  try {
    return runTask.runInContext(context, { timeout: TIME_LIMIT_MS }) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new InvalidSchemaError(
        `checking it took longer than ${TIME_LIMIT_MS} ms. A regex pattern in it probably backtracks catastrophically (ReDoS), use a simpler one`
      );
    }
    throw error;
  } finally {
    sandbox.task = undefined;
  }
}

/**
 * Compile a schema with the dialect it declares. Each gets its own Ajv, so an
 * `$id` neither clashes with nor can be referenced from another caller's schema.
 */
function compile(schema: Record<string, unknown>): ValidateFunction {
  const { $schema, ...rest } = schema;
  const dialect = typeof $schema === 'string' ? $schema : '';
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
    validator = withTimeLimit(() => compile(schema));
  } catch (error) {
    if (error instanceof InvalidSchemaError) throw error;
    throw new InvalidSchemaError(error instanceof Error ? error.message : String(error));
  }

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
  if (withTimeLimit(() => validate(value))) return { valid: true };

  const error = (validate.errors ?? [])
    .map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`.trim())
    .join('; ');

  return { valid: false, error: error || 'value does not match schema' };
}
