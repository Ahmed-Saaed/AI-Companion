/**
 * WHY ISOLATED worker_threads WITH SEMAPHORE(2), 256 MB HEAP, AND AWAITED TERMINATE:
 * 1. An in-process semaphore caps concurrent book parser threads at 2 so peak memory stays
 *    bounded (~512 MB worst case) even if BullMQ processes multiple books concurrently.
 * 2. On timeout (60s), we await worker.terminate() BEFORE returning PARSER_TIMEOUT so the
 *    OS closes all file handles to the temp PDF/EPUB before DocumentIngestionService calls
 *    rm(tempDir) (critical on Windows where open handles throw EBUSY/EPERM).
 * 3. Worker script resolution works seamlessly both from compiled dist/*.js and from
 *    TypeScript src/*.ts under tsx/Vitest via import.meta.url.
 */
import { Worker } from 'node:worker_threads';
import { Injectable } from '@nestjs/common';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import type {
  DocumentParseOutcome,
  DocumentParserPort,
  ParseDocumentFileRequest,
} from '../ports/index.js';

class AsyncSemaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return () => this.release();
    }
    await new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
    this.active += 1;
    return () => this.release();
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) {
      next();
    }
  }
}

@Injectable()
export class IsolatedDocumentParserAdapter implements DocumentParserPort {
  private readonly semaphore = new AsyncSemaphore(
    SYSTEM_LIMITS.parserMaxConcurrentThreadsPerWorker,
  );

  constructor(private readonly customWorkerUrl?: URL) {}

  private resolveWorkerConfig(): { readonly url: URL; readonly execArgv?: string[] } {
    if (this.customWorkerUrl) {
      const isTs = this.customWorkerUrl.pathname.endsWith('.ts');
      return isTs
        ? { url: this.customWorkerUrl, execArgv: ['--import', 'tsx'] }
        : { url: this.customWorkerUrl };
    }

    const isCompiledJs = import.meta.url.endsWith('.js');
    if (isCompiledJs) {
      return { url: new URL('./parser.worker.js', import.meta.url) };
    }
    return {
      url: new URL('./parser.worker.ts', import.meta.url),
      execArgv: ['--import', 'tsx'],
    };
  }

  async parseFromTempFile(request: ParseDocumentFileRequest): Promise<DocumentParseOutcome> {
    const release = await this.semaphore.acquire();
    try {
      return await this.runInWorker(request);
    } finally {
      release();
    }
  }

  private runInWorker(request: ParseDocumentFileRequest): Promise<DocumentParseOutcome> {
    const { url, execArgv } = this.resolveWorkerConfig();

    return new Promise<DocumentParseOutcome>((resolve) => {
      let settled = false;
      const worker = new Worker(url, {
        workerData: request,
        resourceLimits: {
          maxOldGenerationSizeMb: SYSTEM_LIMITS.parserWorkerMaxHeapMb,
        },
        ...(execArgv ? { execArgv } : {}),
      });

      const finish = (outcome: DocumentParseOutcome) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };

      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        void worker
          .terminate()
          .catch(() => undefined)
          .finally(() => {
            resolve({
              status: 'rejected',
              failureCode: 'PARSER_TIMEOUT',
              safeDiagnosticMessage: `Book parsing exceeded the ${request.timeoutMs}ms timeout`,
            });
          });
      }, request.timeoutMs);

      worker.once('message', (outcome: DocumentParseOutcome) => {
        finish(outcome);
      });

      worker.once('error', () => {
        finish({
          status: 'rejected',
          failureCode: 'MALFORMED_DOCUMENT',
          safeDiagnosticMessage: 'Isolated parser worker terminated with an error',
        });
      });

      worker.once('exit', (code) => {
        if (!settled) {
          finish({
            status: 'rejected',
            failureCode: 'MALFORMED_DOCUMENT',
            safeDiagnosticMessage: `Isolated parser worker exited unexpectedly (code ${code})`,
          });
        }
      });
    });
  }
}
