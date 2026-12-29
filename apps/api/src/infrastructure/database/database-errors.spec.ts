import { BadRequestException, ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { mapPgError } from './database-errors.js';
import { seedLocalDatabase } from './seed.js';

describe('mapPgError and seed production guard', () => {
  it('unwraps DrizzleQueryError.cause and maps 23505 unique violations to ConflictException', () => {
    const wrapped = {
      name: 'DrizzleQueryError',
      message: 'Failed query',
      cause: {
        code: '23505',
        constraint: 'usage_ledger_idempotency_key_unique',
      },
    };

    const mapped = mapPgError(wrapped);
    expect(mapped).toBeInstanceOf(ConflictException);
    const body = (mapped as ConflictException).getResponse() as Record<string, unknown>;
    expect(body['code']).toBe('CONFLICT');
    expect(body['details']).toEqual({ constraint: 'usage_ledger_idempotency_key_unique' });
  });

  it('maps 23514 quota_balances check violations to QUOTA_EXCEEDED (402) and other checks to VALIDATION_ERROR (400)', () => {
    const quotaErr = mapPgError({
      cause: {
        code: '23514',
        constraint: 'quota_balances_reservation_headroom_chk',
      },
    });
    expect(quotaErr).toBeInstanceOf(HttpException);
    expect((quotaErr as HttpException).getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(((quotaErr as HttpException).getResponse() as Record<string, unknown>)['code']).toBe(
      'QUOTA_EXCEEDED',
    );

    const validationErr = mapPgError({
      cause: {
        code: '23514',
        constraint: 'documents_byte_size_chk',
      },
    });
    expect(validationErr).toBeInstanceOf(BadRequestException);
    expect(
      ((validationErr as BadRequestException).getResponse() as Record<string, unknown>)['code'],
    ).toBe('VALIDATION_ERROR');
  });

  it('maps 23503 foreign key violations to ConflictException and passes unknown errors through', () => {
    const fkErr = mapPgError({
      cause: {
        code: '23503',
        constraint: 'documents_space_owner_fk',
      },
    });
    expect(fkErr).toBeInstanceOf(ConflictException);

    const unknown = new Error('network timeout');
    expect(mapPgError(unknown)).toBe(unknown);
  });

  it('refuses to run seedLocalDatabase when NODE_ENV is production', async () => {
    await expect(
      seedLocalDatabase('postgresql://unused:unused@localhost:5432/unused', 'production'),
    ).rejects.toThrow(/production/i);
  });

  it('handles deeply nested causes, missing constraint names, unknown SQLSTATEs, and non-object errors safely (AC-8)', () => {
    const deep = {
      cause: {
        cause: {
          code: '23505',
        },
      },
    };
    const mappedDeep = mapPgError(deep);
    expect(mappedDeep).toBeInstanceOf(ConflictException);
    expect(
      ((mappedDeep as ConflictException).getResponse() as Record<string, unknown>)['details'],
    ).toBeUndefined();

    const serializationErr = { cause: { code: '40001' } };
    expect(mapPgError(serializationErr)).toBe(serializationErr);

    expect(mapPgError(null)).toBeNull();
    expect(mapPgError('plain-string-error')).toBe('plain-string-error');
  });
});
