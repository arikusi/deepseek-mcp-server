import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, resetConfig } from './config.js';
import { ConfigError } from './errors.js';

function load(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  resetConfig();
  return loadConfig();
}

describe('reading environment variables', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-test');
    log = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetConfig();
  });

  it.each(['60s', '1,000', 'abc', '-5', '0'])('refuses REQUEST_TIMEOUT=%s by name', (value) => {
    try {
      load({ REQUEST_TIMEOUT: value });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).issues[0].path).toBe('REQUEST_TIMEOUT');
    }
  });

  it('reads numbers in full', () => {
    expect(load({ MAX_MESSAGE_LENGTH: '1e6' }).maxMessageLength).toBe(1_000_000);
    expect(load({ HTTP_PORT: ' 8080 ' }).httpPort).toBe(8080);
    expect(() => load({ HTTP_PORT: '70000' })).toThrow(ConfigError);
    expect(() => load({ HTTP_PORT: '80.5' })).toThrow(ConfigError);
  });

  it('treats an empty variable as unset', () => {
    const config = load({
      DEEPSEEK_BASE_URL: '',
      REQUEST_TIMEOUT: '',
      SHOW_COST_INFO: '',
      DEFAULT_MODEL: '',
      TRANSPORT: '',
      HTTP_AUTH_TOKEN: '',
      HTTP_ALLOWED_HOSTS: ' , ',
    });
    expect(config).toMatchObject({
      baseUrl: 'https://api.deepseek.com',
      requestTimeout: 60000,
      showCostInfo: true,
      defaultModel: 'deepseek-flash',
      transport: 'stdio',
    });
    expect(config.httpAuthToken).toBeUndefined();
  });

  it.each([
    ['1', true],
    ['TRUE', true],
    ['yes', true],
    ['on', true],
    ['0', false],
    ['False', false],
    ['no', false],
    ['off', false],
  ])('understands ENABLE_MULTIMODAL=%s', (value, expected) => {
    expect(load({ ENABLE_MULTIMODAL: value }).enableMultimodal).toBe(expected);
    expect(load({ FALLBACK_ENABLED: value }).fallbackEnabled).toBe(expected);
  });

  it('warns about values it cannot use and keeps the default', () => {
    const config = load({ FALLBACK_ENABLED: 'maybe', DEFAULT_MODEL: 'gpt-4' });
    expect(config).toMatchObject({ fallbackEnabled: true, defaultModel: 'deepseek-flash' });
    const warnings = log.mock.calls.flat().join('\n');
    expect(warnings).toContain('FALLBACK_ENABLED');
    expect(warnings).toContain('gpt-4');
  });
});
