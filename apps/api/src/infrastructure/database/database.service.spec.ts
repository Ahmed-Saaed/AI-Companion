import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from './database.service.js';
import type { AppDatabase } from './database.tokens.js';

function createMockConfig(adapterMode: 'stub' | 'live'): ConfigService<ApiEnv, true> {
  return {
    get: vi.fn((key: keyof ApiEnv) => {
      if (key === 'ADAPTER_MODE') {
        return adapterMode;
      }
      return undefined;
    }),
  } as unknown as ConfigService<ApiEnv, true>;
}

describe('DatabaseService (AC-8)', () => {
  it('throws DATABASE_UNAVAILABLE from getDb() and reports stub readiness when ADAPTER_MODE=stub', async () => {
    const service = new DatabaseService(createMockConfig('stub'), null, null);

    expect(() => service.getDb()).toThrow(ServiceUnavailableException);
    try {
      service.getDb();
    } catch (err) {
      expect(
        ((err as ServiceUnavailableException).getResponse() as Record<string, unknown>)['code'],
      ).toBe('DATABASE_UNAVAILABLE');
    }

    await expect(service.checkReadiness()).resolves.toBe('stub');
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
  });

  it('commits withTransaction() results and maps PostgreSQL constraint errors through mapPgError()', async () => {
    const mockDb = {
      transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({ tx: true })),
    } as unknown as AppDatabase;
    const mockPool = {
      query: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as Pool;

    const service = new DatabaseService(createMockConfig('live'), mockDb, mockPool);
    expect(service.getDb()).toBe(mockDb);

    const committed = await service.withTransaction(async () => 'ok');
    expect(committed).toBe('ok');

    (mockDb.transaction as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      cause: {
        code: '23505',
        constraint: 'outbox_jobs_deduplication_job_id_unique',
      },
    });
    await expect(service.withTransaction(async () => 'never')).rejects.toBeInstanceOf(
      ConflictException,
    );

    await service.onApplicationShutdown();
    expect(mockPool.end).toHaveBeenCalledTimes(1);
  });

  it('reports up when SELECT 1 succeeds and down when pool is missing or rejects in live mode', async () => {
    const noPoolService = new DatabaseService(createMockConfig('live'), null, null);
    await expect(noPoolService.checkReadiness()).resolves.toBe('down');

    const healthyPool = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as Pool;
    const healthyService = new DatabaseService(createMockConfig('live'), null, healthyPool);
    await expect(healthyService.checkReadiness()).resolves.toBe('up');
    expect(healthyPool.query).toHaveBeenCalledWith('SELECT 1');

    const failingPool = {
      query: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as Pool;
    const failingService = new DatabaseService(createMockConfig('live'), null, failingPool);
    await expect(failingService.checkReadiness()).resolves.toBe('down');
  });
});
