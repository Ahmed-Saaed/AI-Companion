import { Module } from '@nestjs/common';
import { AiProvidersModule } from '../../infrastructure/ai/ai-providers.module.js';
import { RetrievalModule } from '../../infrastructure/retrieval/retrieval.module.js';
import { StreamBufferModule } from '../../infrastructure/streaming/stream-buffer.module.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';
import { RagPromptAssembler } from './rag-prompt-assembler.js';

@Module({
  imports: [AiProvidersModule, RetrievalModule, StreamBufferModule],
  controllers: [ChatController],
  providers: [RagPromptAssembler, ChatService],
  exports: [ChatService, RagPromptAssembler],
})
export class ChatModule {}
