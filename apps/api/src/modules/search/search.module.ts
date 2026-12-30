import { Module } from '@nestjs/common';
import { AiProvidersModule } from '../../infrastructure/ai/ai-providers.module.js';
import { RetrievalModule } from '../../infrastructure/retrieval/retrieval.module.js';
import { RedisQueryEmbeddingCache } from './redis-query-embedding-cache.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [AiProvidersModule, RetrievalModule],
  controllers: [SearchController],
  providers: [RedisQueryEmbeddingCache, SearchService],
  exports: [SearchService],
})
export class SearchModule {}
