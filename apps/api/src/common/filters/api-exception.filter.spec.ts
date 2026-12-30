import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { apiErrorEnvelopeSchema } from '@ai-companion/shared';
import { ApiExceptionFilter } from './api-exception.filter.js';

function createHttpHostMock(requestId?: string) {
  const send = vi.fn();
  const status = vi.fn(() => ({ send }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({
        id: requestId,
        method: 'POST',
        url: '/v1/spaces',
      }),
    }),
  } as unknown as ArgumentsHost;

  return { host, status, send };
}

describe('ApiExceptionFilter error normalization and redaction boundary', () => {
  it('maps standard Nest HttpExceptions (400, 401, 403, 429) to stable ApiErrorCodes', () => {
    const filter = new ApiExceptionFilter();

    const cases = [
      {
        exc: new BadRequestException(['name must not be empty', 'invalid limit']),
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
      },
      {
        exc: new UnauthorizedException('Missing session token'),
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED',
      },
      {
        exc: new ForbiddenException('Cross-space access denied'),
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN',
      },
      {
        exc: new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS),
        expectedStatus: 429,
        expectedCode: 'RATE_LIMITED',
      },
    ] as const;

    for (const testCase of cases) {
      const { host, status, send } = createHttpHostMock('req_fixed_1');
      filter.catch(testCase.exc, host);

      expect(status).toHaveBeenCalledWith(testCase.expectedStatus);
      const sentPayload = apiErrorEnvelopeSchema.parse(send.mock.calls[0]?.[0]);
      expect(sentPayload.code).toBe(testCase.expectedCode);
      expect(sentPayload.requestId).toBe('req_fixed_1');
    }
  });

  it('preserves explicit domain error codes such as QUOTA_EXCEEDED on HttpException payloads', () => {
    const filter = new ApiExceptionFilter();
    const { host, status, send } = createHttpHostMock('req_quota_9');

    filter.catch(
      new HttpException(
        {
          code: 'QUOTA_EXCEEDED',
          message: 'Starter managed allowance reached; add a BYOK key or top up',
        },
        HttpStatus.PAYMENT_REQUIRED,
      ),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.PAYMENT_REQUIRED);
    const body = apiErrorEnvelopeSchema.parse(send.mock.calls[0]?.[0]);
    expect(body.code).toBe('QUOTA_EXCEEDED');
  });

  it('redacts unexpected internal Error messages and generates a fallback requestId when missing', () => {
    // covers: AGENTS.md rule never return provider secrets or raw stack traces
    const filter = new ApiExceptionFilter();
    const { host, status, send } = createHttpHostMock(undefined);

    filter.catch(
      new Error('FATAL: connection failed for postgresql://user:super_secret_pw@neon.tech'),
      host,
    );

    expect(status).toHaveBeenCalledWith(500);
    const body = apiErrorEnvelopeSchema.parse(send.mock.calls[0]?.[0]);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.message).toBe('An unexpected server error occurred');
    expect(body.message).not.toContain('super_secret_pw');
    expect(body.requestId.length).toBeGreaterThan(10);
  });

  it('preserves structured details on HttpException envelopes and drops non-object details (Spec 0005 AC-3)', () => {
    // covers: Spec 0005 AC-1, AC-3
    const filter = new ApiExceptionFilter();
    const { host, status, send } = createHttpHostMock('req_dup_1');

    filter.catch(
      new HttpException(
        {
          code: 'DUPLICATE_DOCUMENT',
          message: 'Duplicate note',
          details: {
            existingDocument: {
              id: '01950000-0000-7000-8000-000000000001',
              originalFilename: 'notes.md',
              status: 'indexed',
              createdAt: '2026-12-30T00:00:00.000Z',
            },
          },
        },
        HttpStatus.CONFLICT,
      ),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    const body = apiErrorEnvelopeSchema.parse(send.mock.calls[0]?.[0]);
    expect(body.code).toBe('DUPLICATE_DOCUMENT');
    expect(body.details).toEqual({
      existingDocument: {
        id: '01950000-0000-7000-8000-000000000001',
        originalFilename: 'notes.md',
        status: 'indexed',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
    });

    const nonObject = createHttpHostMock('req_arr_1');
    filter.catch(
      new HttpException(
        {
          code: 'UPLOAD_INVALID',
          message: 'Invalid upload',
          details: ['not-a-record'],
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
      nonObject.host,
    );
    const stripped = apiErrorEnvelopeSchema.parse(nonObject.send.mock.calls[0]?.[0]);
    expect(stripped.details).toBeUndefined();
  });
});
