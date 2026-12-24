import { describe, it, expect } from 'vitest';
import {
  BaseError,
  ConfigError,
  ApiError,
} from './errors.js';

describe('errors', () => {
  describe('BaseError', () => {
    it('should set name to class name', () => {
      const error = new BaseError('test');
      expect(error.name).toBe('BaseError');
      expect(error.message).toBe('test');
    });

    it('should support cause chaining', () => {
      const cause = new Error('root cause');
      const error = new BaseError('wrapper', { cause });
      expect(error.cause).toBe(cause);
    });

    it('should be instanceof Error', () => {
      const error = new BaseError('test');
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(BaseError);
    });
  });

  describe('ConfigError', () => {
    it('should store validation issues', () => {
      const issues = [
        { path: 'apiKey', message: 'DEEPSEEK_API_KEY is required' },
      ];
      const error = new ConfigError('Config failed', issues);
      expect(error.issues).toEqual(issues);
      expect(error.name).toBe('ConfigError');
    });

    it('should default to empty issues', () => {
      const error = new ConfigError('Config failed');
      expect(error.issues).toEqual([]);
    });

    it('should be instanceof BaseError', () => {
      const error = new ConfigError('test');
      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(ConfigError);
    });
  });

  describe('ApiError', () => {
    it('should store statusCode and retryable flag', () => {
      const error = new ApiError('API failed', {
        statusCode: 500,
        retryable: true,
      });
      expect(error.statusCode).toBe(500);
      expect(error.retryable).toBe(true);
      expect(error.name).toBe('ApiError');
    });

    it('should default retryable to false', () => {
      const error = new ApiError('API failed');
      expect(error.retryable).toBe(false);
      expect(error.statusCode).toBeUndefined();
    });

    it('should support cause chaining', () => {
      const cause = new Error('network');
      const error = new ApiError('API failed', { cause });
      expect(error.cause).toBe(cause);
    });
  });
});
