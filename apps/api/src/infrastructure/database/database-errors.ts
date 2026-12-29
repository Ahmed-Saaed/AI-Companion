/**
 * WHY WE UNWRAP DrizzleQueryError.cause BEFORE MAPPING POSTGRESQL SQLSTATES:
 * Drizzle ORM v0.45+ wraps node-postgres DatabaseError instances inside DrizzleQueryError,
 * placing the driver's SQLSTATE `code` (23505, 23514, 23503) and `constraint` name on
 * `err.cause`. Mapping those codes here turns race-condition constraint violations into
 * typed ApiErrorEnvelope exceptions without pre-check queries or raw SQL leaks.
 */
import { BadRequestException, ConflictException, HttpException, HttpStatus } from '@nestjs/common';

interface PgDriverErrorShape {
  readonly code?: unknown;
  readonly constraint?: unknown;
  readonly cause?: unknown;
}

function extractPgError(error: unknown): { code: string; constraint?: string } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && typeof current === 'object'; depth += 1) {
    const candidate = current as PgDriverErrorShape;
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return null;
}

export function mapPgError(error: unknown): unknown {
  const pgError = extractPgError(error);
  if (!pgError) {
    return error;
  }

  const details = pgError.constraint ? { constraint: pgError.constraint } : undefined;

  switch (pgError.code) {
    case '23505':
      return new ConflictException({
        code: 'CONFLICT',
        message: 'A conflicting record already exists',
        details,
      });
    case '23514':
      if (pgError.constraint?.startsWith('quota_balances_')) {
        return new HttpException(
          {
            code: 'QUOTA_EXCEEDED',
            message: 'Available quota balance is insufficient for this operation',
            details,
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      return new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Database constraint check failed for the supplied values',
        details,
      });
    case '23503':
      return new ConflictException({
        code: 'CONFLICT',
        message: 'Referenced resource does not exist or cannot be deleted while in use',
        details,
      });
    default:
      return error;
  }
}
