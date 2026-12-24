/**
 * DeepSeek API client: the OpenAI SDK pointed at DeepSeek, with a circuit
 * breaker per model and a fallback to the other model.
 */

import OpenAI from 'openai';
import { getConfig } from './config.js';
import { ApiError, CircuitBreakerOpenError, FallbackExhaustedError } from './errors.js';
import { CircuitBreaker } from './circuit-breaker.js';
import {
  buildChatRequest,
  buildFimRequest,
  effectiveTemperature,
  resolveChatRoute,
  type ChatRoute,
} from './deepseek-request.js';
import { ChatStreamAccumulator, pickUsage } from './deepseek-stream.js';
import { withIdleTimeout } from './idle-timeout.js';
import { toWireModel, type DeepSeekModel, type WireModel } from './models.js';
import { classifyFailure, countsAgainstBreaker, shouldFallBack } from './upstream-errors.js';
import type {
  ChatCompletionParams,
  ChatCompletionResponse,
  DeepSeekRawCompletionResponse,
  DeepSeekStreamChunk,
  EffectiveRequest,
  FallbackInfo,
  FimCompletionParams,
  FimCompletionResponse,
} from './types.js';
import { getErrorMessage } from './types.js';

/** Flash and Pro are different models, so each can stand in for the other. */
const FALLBACK_MODEL: Record<WireModel, WireModel> = {
  'deepseek-flash': 'deepseek-v4-pro',
  'deepseek-v4-pro': 'deepseek-flash',
};

export interface CallOptions {
  /** Cancels the upstream request */
  signal?: AbortSignal;
  /** Called as the answer streams in, with the characters received so far */
  onProgress?: (receivedChars: number) => void;
}

/** Extended response with optional fallback + effective-request audit info */
export interface ChatCompletionResponseWithFallback extends ChatCompletionResponse {
  fallback?: FallbackInfo;
  /** What was actually sent for the attempt that produced this response */
  effective?: EffectiveRequest;
}

interface ResilientCall<T> {
  /** Prefix for error messages and logs */
  label: string;
  requested: DeepSeekModel;
  canFallBack: boolean;
  signal?: AbortSignal;
  run: (model: WireModel) => Promise<T>;
}

function hasImages(params: ChatCompletionParams): boolean {
  return params.messages.some(
    (message) =>
      Array.isArray(message.content) && message.content.some((part) => part.type === 'image_url')
  );
}

export class DeepSeekClient {
  private readonly client: OpenAI;
  private betaClient: OpenAI | null = null;
  private readonly circuitBreakers = new Map<WireModel, CircuitBreaker>();

  constructor() {
    this.client = this.createSdkClient(getConfig().baseUrl);
  }

  private createSdkClient(baseURL: string): OpenAI {
    const config = getConfig();
    return new OpenAI({
      apiKey: config.apiKey,
      baseURL,
      timeout: config.requestTimeout,
      maxRetries: config.maxRetries,
      fetch: withIdleTimeout(globalThis.fetch, config.requestTimeout),
    });
  }

  /** Only FIM lives on the Beta endpoint, so its client is built on first use. */
  private getBetaClient(): OpenAI {
    this.betaClient ??= this.createSdkClient(
      `${getConfig().baseUrl.replace(/\/+$/, '')}/beta`
    );
    return this.betaClient;
  }

  private getCircuitBreaker(model: WireModel): CircuitBreaker {
    let breaker = this.circuitBreakers.get(model);
    if (!breaker) {
      const config = getConfig();
      breaker = new CircuitBreaker(
        config.circuitBreakerThreshold,
        config.circuitBreakerResetTimeout
      );
      this.circuitBreakers.set(model, breaker);
    }
    return breaker;
  }

  /**
   * Run a call on the requested model, and once more on the other model when
   * DeepSeek itself is the problem.
   */
  private async callWithFallback<T>(
    call: ResilientCall<T>
  ): Promise<{ result: T; model: WireModel; fallback?: FallbackInfo }> {
    const { label, requested, signal } = call;
    const attempt = (model: WireModel) =>
      this.getCircuitBreaker(model).execute(
        () => call.run(model),
        (error) => countsAgainstBreaker(classifyFailure(error, signal))
      );

    const primary = toWireModel(requested);
    try {
      return { result: await attempt(primary), model: primary };
    } catch (error: unknown) {
      const fallbackAllowed =
        getConfig().fallbackEnabled &&
        call.canFallBack &&
        shouldFallBack(classifyFailure(error, signal));
      if (!fallbackAllowed) this.rethrow(error, label, signal);

      const model = FALLBACK_MODEL[primary];
      const reason = getErrorMessage(error);
      console.error(
        `[DeepSeek MCP] ${label}: ${primary} failed (${reason}), falling back to ${model}`
      );
      try {
        return {
          result: await attempt(model),
          model,
          fallback: { originalModel: requested, fallbackModel: model, reason },
        };
      } catch (fallbackError: unknown) {
        if (signal?.aborted) this.rethrow(fallbackError, label, signal);
        throw new FallbackExhaustedError(
          `All models failed (${label}). Primary (${requested}): ${reason}. Fallback (${model}): ${getErrorMessage(fallbackError)}`,
          [requested, model],
          { cause: fallbackError }
        );
      }
    }
  }

  private rethrow(error: unknown, label: string, signal?: AbortSignal): never {
    if (signal?.aborted) {
      throw new ApiError('Request cancelled by the client', { cause: error });
    }
    if (error instanceof ApiError || error instanceof CircuitBreakerOpenError) throw error;
    throw new ApiError(`${label} Error: ${getErrorMessage(error)}`, { cause: error });
  }

  /**
   * Create a chat completion. The answer is streamed from DeepSeek and returned
   * once it is complete.
   */
  async createChatCompletion(
    params: ChatCompletionParams,
    options: CallOptions = {}
  ): Promise<ChatCompletionResponseWithFallback> {
    const route = resolveChatRoute(params.model, params.thinking);
    const { result, model, fallback } = await this.callWithFallback({
      label: 'DeepSeek API',
      requested: params.model,
      // Pro accepts image parts but cannot see them, so it would answer blind
      canFallBack: !hasImages(params),
      signal: options.signal,
      run: (attemptModel) => this.streamChat(params, { ...route, model: attemptModel }, options),
    });

    return {
      ...result,
      ...(fallback ? { fallback } : {}),
      effective: {
        model,
        thinking: route.thinking,
        temperature: effectiveTemperature(route, params.temperature),
      },
    };
  }

  private async streamChat(
    params: ChatCompletionParams,
    route: ChatRoute,
    { signal, onProgress }: CallOptions
  ): Promise<ChatCompletionResponse> {
    const stream = await this.client.chat.completions.create(
      buildChatRequest(params, route) as unknown as OpenAI.ChatCompletionCreateParamsStreaming,
      { signal }
    );

    const answer = new ChatStreamAccumulator(route.model);
    for await (const chunk of stream) {
      answer.push(chunk as unknown as DeepSeekStreamChunk);
      onProgress?.(answer.receivedLength);
    }
    // The SDK ends the iteration quietly on abort; a half answer must not pass
    // for a whole one.
    signal?.throwIfAborted();
    return answer.finish();
  }

  /** Create a FIM (Fill-in-the-Middle) completion */
  async createFimCompletion(
    params: FimCompletionParams,
    options: CallOptions = {}
  ): Promise<FimCompletionResponse & { fallback?: FallbackInfo }> {
    const { result, fallback } = await this.callWithFallback({
      label: 'DeepSeek FIM API',
      requested: params.model,
      canFallBack: true,
      signal: options.signal,
      run: (model) => this.completeFim(params, model, options),
    });
    return { ...result, ...(fallback ? { fallback } : {}) };
  }

  private async completeFim(
    params: FimCompletionParams,
    model: WireModel,
    { signal }: CallOptions
  ): Promise<FimCompletionResponse> {
    const response = (await this.getBetaClient().completions.create(
      buildFimRequest(params, model) as unknown as OpenAI.CompletionCreateParamsNonStreaming,
      { signal }
    )) as unknown as DeepSeekRawCompletionResponse;

    const choice = response.choices?.[0];
    if (!choice) throw new ApiError('No response from DeepSeek FIM API');

    return {
      text: choice.text || '',
      model: response.model,
      usage: pickUsage(response.usage),
      finish_reason: choice.finish_reason || 'stop',
    };
  }

  /** Test API connection */
  async testConnection(): Promise<boolean> {
    try {
      const response = await this.createChatCompletion({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: 'Hi' }],
        max_tokens: 10,
      });
      return Boolean(response.content);
    } catch (error: unknown) {
      console.error('Connection test failed:', getErrorMessage(error));
      return false;
    }
  }
}
