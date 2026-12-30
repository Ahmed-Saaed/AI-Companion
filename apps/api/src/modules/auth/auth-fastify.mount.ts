/**
 * WHY BETTER AUTH MOUNTS INSIDE AN ENCAPSULATED FASTIFY SCOPE WITH RAW BUFFER PARSING:
 * 1. Fastify's default JSON body parser consumes the incoming stream before Better Auth's
 *    Fetch handler reads it. Registering an encapsulated scope with removeAllContentTypeParsers()
 *    hands Better Auth the untouched raw Buffer while leaving NestJS /v1/* JSON parsing intact.
 * 2. Overwriting x-forwarded-for with Fastify's hop-validated request.ip prevents attackers
 *    from spoofing leftmost X-Forwarded-For headers to bypass Better Auth rate limits.
 * 3. Forwarding response.headers.getSetCookie() preserves multiple Set-Cookie headers intact.
 * 4. In ADAPTER_MODE=stub, /api/auth/* emits the exact ApiErrorEnvelope JSON directly with
 *    HTTP 503 SERVICE_UNAVAILABLE (never a fake auth bypass).
 */
import { randomUUID } from 'node:crypto';
import type { ApiErrorEnvelope } from '@ai-companion/shared';
import type { ConfigService } from '@nestjs/config';
import type { FastifyInstance } from 'fastify';
import type { ApiEnv } from '../../config/env.schema.js';
import type { BetterAuthService } from './better-auth.service.js';

export function registerBetterAuthFastifyScope(
  fastify: FastifyInstance,
  betterAuthService: BetterAuthService,
  config: ConfigService<ApiEnv, true>,
): void {
  const baseUrl = config.get('BETTER_AUTH_URL', { infer: true });

  void fastify.register(async (authScope) => {
    authScope.removeAllContentTypeParsers();
    authScope.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });

    authScope.all('/api/auth/*', async (request, reply) => {
      const requestId =
        typeof request.id === 'string' && request.id.length > 0 ? request.id : randomUUID();

      const auth = betterAuthService.getAuth();
      if (!auth) {
        const envelope: ApiErrorEnvelope = {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Authentication endpoints are disabled in ADAPTER_MODE=stub',
          requestId,
        };
        return reply.status(503).header('content-type', 'application/json').send(envelope);
      }

      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) {
          continue;
        }
        if (Array.isArray(value)) {
          for (const item of value) {
            headers.append(key, item);
          }
        } else {
          headers.set(key, value);
        }
      }

      // Overwrite x-forwarded-for with Fastify's validated request.ip so rate limiting
      // cannot be bypassed with client-supplied spoofed proxy headers.
      headers.set('x-forwarded-for', request.ip);

      const url = new URL(request.url, baseUrl);
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      const rawBody =
        hasBody && Buffer.isBuffer(request.body) && request.body.byteLength > 0
          ? new Uint8Array(request.body)
          : undefined;

      const webRequest = new Request(url, {
        method: request.method,
        headers,
        ...(rawBody ? { body: rawBody } : {}),
      });

      const response = await auth.handler(webRequest);

      reply.status(response.status);

      const setCookies = response.headers.getSetCookie();
      if (setCookies.length > 0) {
        reply.header('set-cookie', setCookies);
      }

      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') {
          return;
        }
        reply.header(key, value);
      });

      const responseBuffer = Buffer.from(await response.arrayBuffer());
      return reply.send(responseBuffer);
    });
  });
}
