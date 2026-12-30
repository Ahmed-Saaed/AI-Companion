import { Global, Module } from '@nestjs/common';
import { VECTOR_RETRIEVAL_PORT } from '../ports/index.js';
import { PostgresHybridRetrievalAdapter } from './postgres-hybrid-retrieval.adapter.js';

@Global()
@Module({
  providers: [
    PostgresHybridRetrievalAdapter,
    {
      provide: VECTOR_RETRIEVAL_PORT,
      useExisting: PostgresHybridRetrievalAdapter,
    },
  ],
  exports: [VECTOR_RETRIEVAL_PORT, PostgresHybridRetrievalAdapter],
})
export class RetrievalModule {}
