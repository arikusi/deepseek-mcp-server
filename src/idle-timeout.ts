/**
 * Gives response bodies a silence limit. The OpenAI SDK stops its timer once the
 * headers are in, so without this a connection that dies halfway would hang
 * forever. DeepSeek sends keep-alive bytes while a request is queued; those
 * count as activity, so a slow answer is never cut off.
 */

export class UpstreamIdleError extends Error {
  constructor(idleMs: number) {
    super(`DeepSeek sent nothing for ${Math.round(idleMs / 1000)} seconds, giving up on the connection`);
    this.name = 'UpstreamIdleError';
  }
}

export function withIdleTimeout(fetchFn: typeof fetch, idleMs: number): typeof fetch {
  return async (input, init) => {
    const response = await fetchFn(input, init);
    if (!response.body) return response;

    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        let expire!: (error: Error) => void;
        const silence = new Promise<never>((_resolve, reject) => {
          expire = reject;
        });
        const timer = setTimeout(() => expire(new UpstreamIdleError(idleMs)), idleMs);
        try {
          const { done, value } = await Promise.race([reader.read(), silence]);
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          controller.error(error);
          reader.cancel(error).catch(() => {});
        } finally {
          clearTimeout(timer);
        }
      },
      cancel: (reason) => reader.cancel(reason),
    });

    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}
