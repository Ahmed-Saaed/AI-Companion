import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@ai-companion/shared';
import {
  ALL_VENDOR_PORT_TOKENS,
  AesGcmEnvelopeKeyring,
  NormalizedProviderException,
  normalizeAndValidateL2Vector1536,
  normalizeArabicSearchText,
} from './index.js';

function tamperBase64FirstByte(base64Input: string): string {
  const bytes = Buffer.from(base64Input, 'base64');
  bytes[0] = (bytes[0] ?? 0) ^ 0xff;
  return bytes.toString('base64');
}

describe('Vendor port tokens, vector/Arabic normalizers, and BYOK envelope keyring', () => {
  it('defines 10 unique Symbol.for injection tokens matching Spec 0001', () => {
    // covers: Spec 0001 10 Symbol vendor port boundaries
    expect(ALL_VENDOR_PORT_TOKENS).toHaveLength(10);
    const uniqueSet = new Set(ALL_VENDOR_PORT_TOKENS);
    expect(uniqueSet.size).toBe(10);
    for (const token of ALL_VENDOR_PORT_TOKENS) {
      expect(typeof token).toBe('symbol');
    }
  });

  it('normalizes valid 1536-dim vectors to unit L2 norm and rejects wrong lengths, NaN, Infinity, and zero vectors', () => {
    const vector = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    vector[0] = -3;
    vector[1535] = 4;

    const normalized = normalizeAndValidateL2Vector1536(vector);
    const normSquared = normalized.reduce((acc, v) => acc + v * v, 0);
    expect(Math.sqrt(normSquared)).toBeCloseTo(1, 9);
    expect(normalized[0]).toBeCloseTo(-0.6, 6);
    expect(normalized[1535]).toBeCloseTo(0.8, 6);

    expect(() => normalizeAndValidateL2Vector1536([1, 2, 3])).toThrow(/1536/);

    const withNan = [...vector];
    withNan[10] = Number.NaN;
    expect(() => normalizeAndValidateL2Vector1536(withNan)).toThrow(/non-finite/);

    const withInf = [...vector];
    withInf[20] = Number.POSITIVE_INFINITY;
    expect(() => normalizeAndValidateL2Vector1536(withInf)).toThrow(/non-finite/);

    const allZeros = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    expect(() => normalizeAndValidateL2Vector1536(allZeros)).toThrow(/Zero-norm/);
  });

  it('normalizes Arabic tashkeel, tatweel, alef variants, alef maqsura, and taa marbuta while preserving bilingual tokens', () => {
    const input = '  كِتَابُ   الإِدارَةِ   وَالْحِكْمَـةِ  على   مَبْدَأٍ  RAG  ';
    expect(normalizeArabicSearchText(input)).toBe(
      'كتاب الاداره والحكمه علي مبدا RAG',
    );
  });

  it('supports zero-downtime master key rotation (decrypting v1 envelopes after rotating to v2) and produces unique ciphertexts', () => {
    // covers: Spec 0001 BYOK master keyring rotation
    const keyV1 = randomBytes(32).toString('base64');
    const keyV2 = randomBytes(32).toString('base64');

    const keyringV1 = new AesGcmEnvelopeKeyring('v1', keyV1);
    const firstEnvelope = keyringV1.encrypt({
      userId: 'usr_10',
      keyRecordId: 'key_55',
      provider: 'google-gemini',
      plaintextApiKey: 'AIzaSyUserPersonalKey12345',
    });
    const secondEnvelope = keyringV1.encrypt({
      userId: 'usr_10',
      keyRecordId: 'key_55',
      provider: 'google-gemini',
      plaintextApiKey: 'AIzaSyUserPersonalKey12345',
    });

    expect(firstEnvelope.ciphertextBase64).not.toBe(secondEnvelope.ciphertextBase64);
    expect(firstEnvelope.wrappedDekBase64).not.toBe(secondEnvelope.wrappedDekBase64);

    const rotatedKeyringV2 = new AesGcmEnvelopeKeyring('v2', keyV2, {
      version: 'v1',
      keyBase64: keyV1,
    });

    expect(
      rotatedKeyringV2.decrypt({
        userId: 'usr_10',
        keyRecordId: 'key_55',
        provider: 'google-gemini',
        envelope: firstEnvelope,
      }),
    ).toBe('AIzaSyUserPersonalKey12345');

    const v2Envelope = rotatedKeyringV2.encrypt({
      userId: 'usr_10',
      keyRecordId: 'key_56',
      provider: 'openai',
      plaintextApiKey: 'sk-proj-user-key-9999',
    });
    expect(v2Envelope.masterKeyVersion).toBe('v2');
  });

  it('rejects tampered ciphertexts, tampered auth tags, retired key versions, and cross-provider or cross-record AAD swaps', () => {
    const keyV1 = randomBytes(32).toString('base64');
    const keyring = new AesGcmEnvelopeKeyring('v1', keyV1);
    const envelope = keyring.encrypt({
      userId: 'usr_1',
      keyRecordId: 'key_1',
      provider: 'openai',
      plaintextApiKey: 'sk-secret-value',
    });

    // Cross-provider AAD swap
    expect(() =>
      keyring.decrypt({
        userId: 'usr_1',
        keyRecordId: 'key_1',
        provider: 'google-gemini',
        envelope,
      }),
    ).toThrow();

    // Cross-record AAD swap
    expect(() =>
      keyring.decrypt({
        userId: 'usr_1',
        keyRecordId: 'key_2',
        provider: 'openai',
        envelope,
      }),
    ).toThrow();

    // Unknown master key version
    expect(() =>
      keyring.decrypt({
        userId: 'usr_1',
        keyRecordId: 'key_1',
        provider: 'openai',
        envelope: { ...envelope, masterKeyVersion: 'v0_retired' },
      }),
    ).toThrow(/Unknown master key version/);

    // Bit-flipped ciphertext and auth tags
    expect(() =>
      keyring.decrypt({
        userId: 'usr_1',
        keyRecordId: 'key_1',
        provider: 'openai',
        envelope: {
          ...envelope,
          ciphertextBase64: tamperBase64FirstByte(envelope.ciphertextBase64),
        },
      }),
    ).toThrow();

    expect(() =>
      keyring.decrypt({
        userId: 'usr_1',
        keyRecordId: 'key_1',
        provider: 'openai',
        envelope: {
          ...envelope,
          payloadAuthTagBase64: tamperBase64FirstByte(
            envelope.payloadAuthTagBase64,
          ),
        },
      }),
    ).toThrow();

    expect(
      () => new AesGcmEnvelopeKeyring('v1', Buffer.from('short').toString('base64')),
    ).toThrow(/32 bytes/);
  });

  it('constructs NormalizedProviderException with typed error codes and retry flags', () => {
    const err = new NormalizedProviderException(
      'RATE_LIMITED',
      'google-gemini',
      true,
      'Provider rate limit reached',
    );
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.provider).toBe('google-gemini');
    expect(err.retryable).toBe(true);
    expect(err.message).toBe('Provider rate limit reached');
  });
});
