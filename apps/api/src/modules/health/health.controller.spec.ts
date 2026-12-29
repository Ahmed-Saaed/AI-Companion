import { ConfigModule } from '@nestjs/config';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { readinessResponseSchema } from '@ai-companion/shared';
import { describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../config/env.schema.js';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DRIZZLE_DB, PG_POOL } from '../../infrastructure/database/database.tokens.js';
import { HealthModule } from './health.module.js';

describe('HealthController /ready database readiness (AC-8)', () => {
  async function createHealthTestApp(readinessResult: 'up' | 'down' | 'stub') {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () =>
            validateApiEnv({
              ...process.env,
              ADAPTER_MODE: readinessResult === 'stub' ? 'stub' : 'live',
            }),
        }),
        DatabaseModule,
        HealthModule,
      ],
    })
      .overrideProvider(PG_POOL)
      .useValue(null)
      .overrideProvider(DRIZZLE_DB)
      .useValue(null)
      .overrideProvider(DatabaseService)
      .useValue({
        checkReadiness: vi.fn().mockResolvedValue(readinessResult),
      })
      .compile();

    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }

  it('returns HTTP 503 with readinessResponseSchema status=error when database check is down in live mode', async () => {
    const app = await createHealthTestApp('down');
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/ready',
      });

      expect(response.statusCode).toBe(503);
      const parsed = readinessResponseSchema.parse(response.json());
      expect(parsed.status).toBe('error');
      expect(parsed.adapterMode).toBe('live');
      expect(parsed.checks['database']).toBe('down');
    } finally {
      await app.close();
    }
  });

  it('returns HTTP 200 with readinessResponseSchema status=ok when database check is up in live mode', async () => {
    const app = await createHealthTestApp('up');
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/ready',
      });

      expect(response.statusCode).toBe(200);
      const parsed = readinessResponseSchema.parse(response.json());
      expect(parsed.status).toBe('ok');
      expect(parsed.adapterMode).toBe('live');
      expect(parsed.checks['database']).toBe('up');
    } finally {
      await app.close();
    }
  });
});
