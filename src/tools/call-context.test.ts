import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCancellable, type ToolExtra } from './call-context.js';

function extraWith(progressToken?: string) {
  const sendNotification = vi.fn().mockResolvedValue(undefined);
  const signal = new AbortController().signal;
  const extra = { signal, sendNotification, _meta: { progressToken } } as unknown as ToolExtra;
  return { extra, sendNotification, signal };
}

describe('runCancellable', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('reports progress while the call lasts, then stops', async () => {
    const { extra, sendNotification, signal } = extraWith('t');
    let finish!: (value: string) => void;
    const result = runCancellable(extra, (options) => {
      expect(options.signal).toBe(signal);
      setTimeout(() => options.onProgress?.(42), 15_000);
      return new Promise<string>((resolve) => (finish = resolve));
    });

    await vi.advanceTimersByTimeAsync(20_000);
    const sent = sendNotification.mock.calls.map(([n]) => n.params);
    expect(sent.map((p) => p.progress)).toEqual([10, 20]);
    expect(sent.every((p) => p.progressToken === 't')).toBe(true);
    expect(sent[1].message).toContain('42 characters');

    finish('done');
    await expect(result).resolves.toBe('done');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it('stays quiet for a client that did not ask, and stops after an error', async () => {
    const quiet = extraWith();
    await runCancellable(quiet.extra, () => vi.advanceTimersByTimeAsync(30_000));
    expect(quiet.sendNotification).not.toHaveBeenCalled();

    const failing = extraWith('t');
    await expect(
      runCancellable(failing.extra, () => Promise.reject(new Error('x')))
    ).rejects.toThrow('x');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(failing.sendNotification).not.toHaveBeenCalled();
  });

  it('works without a request context', async () => {
    await expect(runCancellable(undefined, async () => 1)).resolves.toBe(1);
  });
});
