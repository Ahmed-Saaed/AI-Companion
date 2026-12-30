/**
 * WHY ONE GLOBAL EXCEPTION FILTER MAPS TO @ai-companion/shared ApiErrorEnvelope:
 * Mobile RTK Query hooks and SSE clients rely on stable machine-readable error codes
 * (SPACE_NOT_FOUND, QUOTA_EXCEEDED, VALIDATION_ERROR) plus a correlation requestId.
 * Catching all exceptions here prevents raw stack traces, SQL fragments, or provider
 * API keys from ever leaking into HTTP error bodies.
 */
import { randomUUID } from 'node:crypto';
import {
  Catch,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { ApiErrorCode, ApiErrorEnvelope } from '@ai-companion/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';

function mapStatusToErrorCode(status: number): ApiErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'SERVICE_UNAVAILABLE';
    default:
      return 'INTERNAL_ERROR';
  }
}

@Injectable()
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();
    const requestId =
      typeof request?.id === 'string' && request.id.length > 0 ? request.id : randomUUID();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      const responseRecord =
        typeof rawResponse === 'object' && rawResponse !== null
          ? (rawResponse as Record<string, unknown>)
          : undefined;

      const explicitCode =
        typeof responseRecord?.['code'] === 'string'
          ? (responseRecord['code'] as ApiErrorCode)
          : mapStatusToErrorCode(status);

      const message =
        typeof responseRecord?.['message'] === 'string'
          ? responseRecord['message']
          : Array.isArray(responseRecord?.['message'])
            ? responseRecord['message'].join('; ')
            : exception.message;

      const rawDetails = responseRecord?.['details'];
      const details =
        typeof rawDetails === 'object' && rawDetails !== null && !Array.isArray(rawDetails)
          ? (rawDetails as Record<string, unknown>)
          : undefined;

      // WHY PRESERVING details ON HttpException ENVELOPES:
      // Structured 409 DUPLICATE_DOCUMENT (existingDocument) and 422 UPLOAD_INVALID
      // (failureCode) responses carry typed client-actionable metadata while still
      // keeping stack traces and internal fields stripped out of the error body.
      const body: ApiErrorEnvelope = {
        code: explicitCode,
        message,
        requestId,
        ...(details ? { details } : {}),
      };
      void reply.status(status).send(body);
      return;
    }

    this.logger.error('Unhandled server exception', {
      requestId,
      method: request?.method,
      url: request?.url,
      errorName: exception instanceof Error ? exception.name : 'UnknownError',
    });

    const fallbackBody: ApiErrorEnvelope = {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred',
      requestId,
    };
    void reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send(fallbackBody);
  }
}
