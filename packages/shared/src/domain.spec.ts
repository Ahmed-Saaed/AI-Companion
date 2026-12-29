import { describe, expect, it } from 'vitest';
import {
  ALLOWED_INGESTION_TRANSITIONS,
  DOCUMENT_INGESTION_STATES,
  EMBEDDING_VECTOR_DIMENSIONS,
  SYSTEM_LIMITS,
  canTransitionIngestionState,
  generationStreamEventSchema,
  healthResponseSchema,
} from './index.js';

describe('@ai-companion/shared contracts and ingestion state rules', () => {
  it('enforces valid ingestion transitions and blocks reviving deleted or deleting files', () => {
    // covers: Spec 0001 ingestion state machine invariants
    expect(canTransitionIngestionState('uploaded', 'queued')).toBe(true);
    expect(canTransitionIngestionState('queued', 'extracting')).toBe(true);
    expect(canTransitionIngestionState('extracting', 'chunking')).toBe(true);
    expect(canTransitionIngestionState('chunking', 'embedding')).toBe(true);
    expect(canTransitionIngestionState('embedding', 'indexed')).toBe(true);
    expect(canTransitionIngestionState('indexed', 'queued')).toBe(true);
    expect(canTransitionIngestionState('failed', 'queued')).toBe(true);
    expect(canTransitionIngestionState('deleting', 'deleted')).toBe(true);
    expect(canTransitionIngestionState('deleting', 'failed')).toBe(true);

    expect(canTransitionIngestionState('deleting', 'indexed')).toBe(false);
    expect(canTransitionIngestionState('deleting', 'queued')).toBe(false);
    for (const target of DOCUMENT_INGESTION_STATES) {
      expect(canTransitionIngestionState('deleted', target)).toBe(false);
    }
  });

  it('allows immediate cancellation into deleting from every non-deleted active or failed state', () => {
    const cancellableStates = DOCUMENT_INGESTION_STATES.filter(
      (state) => state !== 'deleting' && state !== 'deleted',
    );
    for (const state of cancellableStates) {
      expect(ALLOWED_INGESTION_TRANSITIONS[state]).toContain('deleting');
    }
  });

  it('locks embedding vector dimension to 1536 and enforces Phase 0 file and quota ceilings', () => {
    // covers: Spec 0001 dual quota and parser ceilings
    expect(EMBEDDING_VECTOR_DIMENSIONS).toBe(1536);
    expect(SYSTEM_LIMITS.maxFileBytes).toBe(50 * 1024 * 1024);
    expect(SYSTEM_LIMITS.maxBookPages).toBe(800);
    expect(SYSTEM_LIMITS.freeByokStorageCapBytes).toBe(50 * 1024 * 1024);
    expect(SYSTEM_LIMITS.paidStarterStorageCapBytes).toBe(1024 * 1024 * 1024);
    expect(SYSTEM_LIMITS.freeByokStorageCapBytes).toBeLessThan(
      SYSTEM_LIMITS.paidStarterStorageCapBytes,
    );
    expect(SYSTEM_LIMITS.paidStarterWholesaleAiCeilingUsd).toBe(0.75);
    expect(SYSTEM_LIMITS.deletionHardPurgeSlaHours).toBe(24);
  });

  it('validates typed SSE stream event envelopes and health payloads with Zod', () => {
    const parsedToken = generationStreamEventSchema.parse({
      eventId: 'evt_1',
      generationId: 'gen_1',
      sequence: 2,
      type: 'token',
      data: { delta: 'مرحبا' },
    });
    expect(parsedToken.type).toBe('token');

    const parsedHealth = healthResponseSchema.parse({
      status: 'ok',
      service: 'ai-companion-api',
      timestamp: new Date().toISOString(),
    });
    expect(parsedHealth.status).toBe('ok');
  });
});
