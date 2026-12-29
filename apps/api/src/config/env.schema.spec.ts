import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateApiEnv } from './env.schema.js';

describe('validateApiEnv startup configuration boundary', () => {
  it('populates safe offline defaults in development and coerces numeric PORT and boolean flags', () => {
    // covers: Spec 0001 offline local boot without external keys
    const env = validateApiEnv({
      PORT: '4100',
      S3_FORCE_PATH_STYLE: 'false',
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.ADAPTER_MODE).toBe('stub');
    expect(env.PORT).toBe(4100);
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.S3_PUBLIC_ENDPOINT).toBe('http://10.0.2.2:9000');
  });

  it('rejects production startup if ADAPTER_MODE is left on stub', () => {
    const validProdKey = randomBytes(32).toString('base64');
    expect(() =>
      validateApiEnv({
        NODE_ENV: 'production',
        ADAPTER_MODE: 'stub',
        BETTER_AUTH_SECRET: 'prod_secret_with_at_least_32_characters_entropy',
        BYOK_MASTER_KEY_CURRENT: validProdKey,
      }),
    ).toThrow(/ADAPTER_MODE=stub/);
  });

  it('rejects production startup if BYOK_MASTER_KEY_CURRENT uses the default zeroed dev key', () => {
    expect(() =>
      validateApiEnv({
        NODE_ENV: 'production',
        ADAPTER_MODE: 'live',
        BETTER_AUTH_SECRET: 'prod_secret_with_at_least_32_characters_entropy',
        BYOK_MASTER_KEY_CURRENT: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      }),
    ).toThrow(/non-default BYOK_MASTER_KEY_CURRENT/);
  });

  it('rejects BETTER_AUTH_SECRET shorter than 32 characters and non-32-byte master keys', () => {
    expect(() =>
      validateApiEnv({
        BETTER_AUTH_SECRET: 'too_short_secret',
      }),
    ).toThrow();

    expect(() =>
      validateApiEnv({
        BYOK_MASTER_KEY_CURRENT: Buffer.from('only-16-bytes-!!').toString('base64'),
      }),
    ).toThrow(/32-byte/);

    expect(() =>
      validateApiEnv({
        BYOK_MASTER_KEY_PREVIOUS: Buffer.from('bad-prev-key').toString('base64'),
      }),
    ).toThrow(/BYOK_MASTER_KEY_PREVIOUS/);
  });

  it('accepts a valid production configuration with rotated current and previous 32-byte master keys', () => {
    const currentKey = randomBytes(32).toString('base64');
    const previousKey = randomBytes(32).toString('base64');

    const parsed = validateApiEnv({
      NODE_ENV: 'production',
      ADAPTER_MODE: 'live',
      PORT: '8080',
      BETTER_AUTH_SECRET: 'prod_better_auth_secret_with_strong_32_plus_length',
      BETTER_AUTH_URL: 'https://api.aicompanion.example.com',
      BYOK_MASTER_KEY_VERSION: 'v2',
      BYOK_MASTER_KEY_CURRENT: currentKey,
      BYOK_MASTER_KEY_PREVIOUS: previousKey,
    });

    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.ADAPTER_MODE).toBe('live');
    expect(parsed.BYOK_MASTER_KEY_VERSION).toBe('v2');
  });
});
