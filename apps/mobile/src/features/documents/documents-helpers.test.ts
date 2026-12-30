import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
}));

vi.mock('@/core/api/base-api', () => ({
  baseApi: {
    injectEndpoints: () => ({}),
  },
}));

import { formatBytes, formatDateTime } from './documents-helpers';
import { readApiError } from './documents.api';
import { utf8ByteLength } from './quick-note-draft';

describe('mobile document helpers (Spec 0005 AC-8)', () => {
  it('formats bytes cleanly across B, KB, and MB ranges (AC-8)', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });

  it('formats timestamps with Western numerals in both English and Arabic and handles null (AC-8)', () => {
    expect(formatDateTime(null, 'en')).toBe('');
    const ar = formatDateTime('2026-12-30T10:15:00.000Z', 'ar');
    expect(ar.length).toBeGreaterThan(0);
    expect(ar).toMatch(/[0-9]/);
    expect(ar).not.toMatch(/[\u0660-\u0669]/);
  });

  it('measures multi-byte Arabic UTF-8 byte lengths accurately without Buffer (AC-8)', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('مرحبا')).toBe(10);
  });

  it('extracts structured ApiErrorEnvelope fields and ignores malformed errors (AC-8)', () => {
    expect(
      readApiError({
        status: 409,
        data: {
          code: 'DUPLICATE_DOCUMENT',
          details: { existingDocument: { id: 'doc_1' } },
        },
      }),
    ).toEqual({
      status: 409,
      code: 'DUPLICATE_DOCUMENT',
      details: { existingDocument: { id: 'doc_1' } },
    });

    expect(readApiError({ status: 'FETCH_ERROR', data: { details: ['not-object'] } })).toEqual({
      status: 'FETCH_ERROR',
      code: undefined,
      details: undefined,
    });

    expect(readApiError(null)).toEqual({
      status: undefined,
      code: undefined,
      details: undefined,
    });
  });
});
