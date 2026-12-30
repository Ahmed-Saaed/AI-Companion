/**
 * WHY THIS WORKER ENTRYPOINT RUNS FRESH PER BOOK:
 * Spawning a dedicated Node worker_threads thread per untrusted PDF/EPUB with
 * resourceLimits.maxOldGenerationSizeMb = 256 prevents memory leaks, malicious font/ZIP
 * payloads, or runaway parser loops from crashing or starving the parent NestJS worker.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { DocumentParseOutcome, ParseDocumentFileRequest } from '../ports/index.js';
import { parseEpubFile } from './epub-parser.js';
import { parsePdfFile } from './pdf-parser.js';

async function main(): Promise<void> {
  if (!parentPort) {
    throw new Error('parser.worker must run inside a Node worker_threads context');
  }

  const request = workerData as ParseDocumentFileRequest;
  let outcome: DocumentParseOutcome;

  try {
    if (request.format === 'pdf') {
      outcome = await parsePdfFile(request);
    } else if (request.format === 'epub') {
      outcome = await parseEpubFile(request);
    } else {
      outcome = {
        status: 'rejected',
        failureCode: 'MALFORMED_DOCUMENT',
        safeDiagnosticMessage: `Unsupported book parser format: ${request.format}`,
      };
    }
  } catch {
    outcome = {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'Unhandled exception inside isolated parser worker',
    };
  }

  parentPort.postMessage(outcome);
}

void main();
