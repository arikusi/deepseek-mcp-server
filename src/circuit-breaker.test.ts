import { describe, it, expect, vi } from 'vitest';
import { CircuitBreaker } from './circuit-breaker.js';
import { CircuitBreakerOpenError } from './errors.js';

describe('CircuitBreaker', () => {
  describe('CLOSED state', () => {
    it('should pass through successful calls', async () => {
      const cb = new CircuitBreaker(3, 1000);
      const result = await cb.execute(() => Promise.resolve('ok'));
      expect(result).toBe('ok');
      expect(cb.getState()).toBe('CLOSED');
    });

    it('should track failures without opening below threshold', async () => {
      const cb = new CircuitBreaker(3, 1000);
      for (let i = 0; i < 2; i++) {
        await expect(
          cb.execute(() => Promise.reject(new Error('fail')))
        ).rejects.toThrow('fail');
      }
      expect(cb.getState()).toBe('CLOSED');
    });

    it('should open after reaching failure threshold', async () => {
      const cb = new CircuitBreaker(3, 1000);
      for (let i = 0; i < 3; i++) {
        await expect(
          cb.execute(() => Promise.reject(new Error('fail')))
        ).rejects.toThrow('fail');
      }
      expect(cb.getState()).toBe('OPEN');
    });

    it('should reset failure count on success', async () => {
      const cb = new CircuitBreaker(3, 1000);
      // 2 failures
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      // 1 success resets
      await cb.execute(() => Promise.resolve('ok'));
      // so two more do not open it
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      expect(cb.getState()).toBe('CLOSED');
    });
  });

  describe('OPEN state', () => {
    it('should reject immediately when open', async () => {
      const cb = new CircuitBreaker(1, 60000);
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      expect(cb.getState()).toBe('OPEN');
      await expect(
        cb.execute(() => Promise.resolve('should not run'))
      ).rejects.toThrow(CircuitBreakerOpenError);
    });

    it('should let a request through again after the timeout', async () => {
      const cb = new CircuitBreaker(1, 100);
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
      expect(cb.getState()).toBe('OPEN');

      // Wait for timeout
      await new Promise((r) => setTimeout(r, 150));
      await expect(cb.execute(() => Promise.resolve('back'))).resolves.toBe('back');
    });
  });

  describe('HALF_OPEN state', () => {
    it('should close on successful probe', async () => {
      const cb = new CircuitBreaker(1, 100);
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();

      await new Promise((r) => setTimeout(r, 150));
      // Probe succeeds
      const result = await cb.execute(() => Promise.resolve('recovered'));
      expect(result).toBe('recovered');
      expect(cb.getState()).toBe('CLOSED');
    });

    it('should re-open on failed probe', async () => {
      const cb = new CircuitBreaker(1, 100);
      await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();

      await new Promise((r) => setTimeout(r, 150));
      // Probe fails
      await expect(
        cb.execute(() => Promise.reject(new Error('still failing')))
      ).rejects.toThrow('still failing');
      expect(cb.getState()).toBe('OPEN');
    });
  });

  describe('errors that do not count', () => {
    const fail = () => Promise.reject(new Error('bad request'));
    const never = () => false;

    it('should stay closed however many there are', async () => {
      const cb = new CircuitBreaker(2, 60000);
      for (let i = 0; i < 5; i++) await expect(cb.execute(fail, never)).rejects.toThrow();
      expect(cb.getState()).toBe('CLOSED');
    });

    it('should free the half-open probe for the next request', async () => {
      const cb = new CircuitBreaker(1, 10);
      await expect(cb.execute(fail)).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 20));
      await expect(cb.execute(fail, never)).rejects.toThrow('bad request');
      await expect(cb.execute(() => Promise.resolve('ok'))).resolves.toBe('ok');
      expect(cb.getState()).toBe('CLOSED');
    });
  });

  it('should allow only one probe at a time while half-open', async () => {
    const cb = new CircuitBreaker(1, 10);
    await expect(cb.execute(() => Promise.reject(new Error('fail')))).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    let finish!: (value: string) => void;
    const probe = cb.execute(() => new Promise<string>((resolve) => (finish = resolve)));
    await expect(cb.execute(() => Promise.resolve('second'))).rejects.toThrow(/probe/);
    finish('ok');
    await expect(probe).resolves.toBe('ok');
  });

  describe('execute passthrough', () => {
    it('should propagate the original error', async () => {
      const cb = new CircuitBreaker(5, 1000);
      const customError = new Error('custom API error');
      await expect(cb.execute(() => Promise.reject(customError))).rejects.toThrow(
        'custom API error'
      );
    });

    it('should return the value from the function', async () => {
      const cb = new CircuitBreaker();
      const result = await cb.execute(() => Promise.resolve({ data: 42 }));
      expect(result).toEqual({ data: 42 });
    });
  });
});
