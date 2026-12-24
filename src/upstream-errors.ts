/**
 * Sorts upstream failures by whose fault they are. Both the circuit breaker and
 * the model fallback decide from this, so they cannot disagree.
 */

import { APIConnectionError, APIConnectionTimeoutError, APIError } from 'openai';
import { CircuitBreakerOpenError } from './errors.js';
import { IncompleteStreamError } from './deepseek-stream.js';
import { UpstreamIdleError } from './idle-timeout.js';

export type FailureKind =
  /** The client cancelled the call */
  | 'aborted'
  /** The request itself is wrong: bad input, bad key, no balance */
  | 'caller'
  /** DeepSeek is overloaded, rate limiting or broken */
  | 'upstream'
  /** We never got through, or the connection went quiet */
  | 'network'
  /** Our own breaker refused to send the request */
  | 'breaker-open';

export function classifyFailure(error: unknown, signal?: AbortSignal): FailureKind {
  if (signal?.aborted) return 'aborted';
  if (error instanceof CircuitBreakerOpenError) return 'breaker-open';
  if (error instanceof UpstreamIdleError) return 'network';
  if (error instanceof APIConnectionTimeoutError) return 'network';
  if (error instanceof APIConnectionError) return 'network';
  if (error instanceof IncompleteStreamError) return 'upstream';
  if (error instanceof APIError) {
    // An error event in the middle of a stream has no HTTP status
    if (error.status === undefined) {
      return error.type === 'invalid_request_error' ? 'caller' : 'upstream';
    }
    return error.status === 429 || error.status >= 500 ? 'upstream' : 'caller';
  }
  // A socket that dies mid-body surfaces as a bare fetch error
  return 'network';
}

/** Does this failure say something about DeepSeek's health? */
export function countsAgainstBreaker(kind: FailureKind): boolean {
  return kind === 'upstream' || kind === 'network';
}

/**
 * Is the other model worth a try? Not after a network failure: both models sit
 * behind the same host, so it would only double the wait.
 */
export function shouldFallBack(kind: FailureKind): boolean {
  return kind === 'upstream' || kind === 'breaker-open';
}
