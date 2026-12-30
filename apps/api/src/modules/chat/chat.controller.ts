/**
 * WHY PRE-HIJACK VALIDATION + CORS HEADER COPYING ON RAW FASTIFY SSE:
 * Calling reply.hijack() bypasses Fastify's normal error handler and CORS hook. Running all
 * Zod validation, auth, ownership, concurrency, and credential checks BEFORE reply.hijack()
 * ensures 4xx responses return clean typed ApiErrorEnvelope JSON, while copying reply's
 * CORS headers onto reply.raw.writeHead preserves browser/mobile web compatibility.
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  conversationIdParamSchema,
  createConversationRequestSchema,
  generationEventsQuerySchema,
  generationIdParamSchema,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  RAG_CONFIG,
  spaceIdParamSchema,
  streamMessageRequestSchema,
  updateConversationRequestSchema,
  type CancelGenerationResponse,
  type ConversationIdParam,
  type ConversationListResponse,
  type ConversationSummaryDto,
  type CreateConversationRequest,
  type DeleteConversationResponse,
  type GenerationEventsQuery,
  type GenerationIdParam,
  type ListConversationsQuery,
  type ListMessagesQuery,
  type MessageListResponse,
  type SpaceIdParam,
  type StreamMessageRequest,
  type UpdateConversationRequest,
} from '@ai-companion/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { ChatService } from './chat.service.js';

function copyCorsHeaders(reply: FastifyReply): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  const existing = reply.getHeaders();
  for (const key of [
    'access-control-allow-origin',
    'access-control-allow-credentials',
    'access-control-expose-headers',
    'vary',
  ]) {
    const val = existing[key];
    if (typeof val === 'string' || Array.isArray(val)) {
      result[key] = val;
    }
  }
  return result;
}

@Controller()
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('spaces/:spaceId/conversations')
  @HttpCode(HttpStatus.CREATED)
  createConversation(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Body({ schema: createConversationRequestSchema.optional() })
    body?: CreateConversationRequest,
  ): Promise<ConversationSummaryDto> {
    return this.chatService.createConversation(currentUser.userId, params.spaceId, body ?? {});
  }

  @Get('spaces/:spaceId/conversations')
  @HttpCode(HttpStatus.OK)
  listConversations(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Query({ schema: listConversationsQuerySchema }) query: ListConversationsQuery,
  ): Promise<ConversationListResponse> {
    return this.chatService.listConversations(currentUser.userId, params.spaceId, query);
  }

  @Patch('spaces/:spaceId/conversations/:conversationId')
  @HttpCode(HttpStatus.OK)
  updateConversation(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: conversationIdParamSchema }) params: ConversationIdParam,
    @Body({ schema: updateConversationRequestSchema }) body: UpdateConversationRequest,
  ): Promise<ConversationSummaryDto> {
    return this.chatService.updateConversation(
      currentUser.userId,
      params.spaceId,
      params.conversationId,
      body,
    );
  }

  @Delete('spaces/:spaceId/conversations/:conversationId')
  @HttpCode(HttpStatus.OK)
  deleteConversation(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: conversationIdParamSchema }) params: ConversationIdParam,
  ): Promise<DeleteConversationResponse> {
    return this.chatService.deleteConversation(
      currentUser.userId,
      params.spaceId,
      params.conversationId,
    );
  }

  @Get('spaces/:spaceId/conversations/:conversationId/messages')
  @HttpCode(HttpStatus.OK)
  listMessages(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: conversationIdParamSchema }) params: ConversationIdParam,
    @Query({ schema: listMessagesQuerySchema }) query: ListMessagesQuery,
  ): Promise<MessageListResponse> {
    return this.chatService.listMessages(
      currentUser.userId,
      params.spaceId,
      params.conversationId,
      query,
    );
  }

  @Post('spaces/:spaceId/conversations/:conversationId/messages/stream')
  @Throttle({ default: { limit: RAG_CONFIG.chatRateLimitPerMinute, ttl: 60_000 } })
  async streamMessage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: conversationIdParamSchema }) params: ConversationIdParam,
    @Body({ schema: streamMessageRequestSchema }) body: StreamMessageRequest,
    @Headers('x-app-language') appLanguage: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const prepared = await this.chatService.prepareStreamGeneration(
      currentUser.userId,
      params.spaceId,
      params.conversationId,
      body,
      appLanguage,
    );

    if (prepared.mode === 'new') {
      this.chatService.startDecoupledGeneration(prepared);
    }

    await this.pipeGenerationSse(
      request,
      reply,
      prepared.generationId,
      prepared.mode === 'reattach' ? prepared.afterSequence : 0,
    );
  }

  @Get('generations/:generationId/events')
  async replayGenerationEvents(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: generationIdParamSchema }) params: GenerationIdParam,
    @Query({ schema: generationEventsQuerySchema }) query: GenerationEventsQuery,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { generationId } = await this.chatService.prepareReplayStream(
      currentUser.userId,
      params.generationId,
    );

    await this.pipeGenerationSse(request, reply, generationId, query.afterSequence);
  }

  @Post('generations/:generationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelGeneration(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: generationIdParamSchema }) params: GenerationIdParam,
  ): Promise<CancelGenerationResponse> {
    return this.chatService.cancelGeneration(currentUser.userId, params.generationId);
  }

  private async pipeGenerationSse(
    request: FastifyRequest,
    reply: FastifyReply,
    generationId: string,
    afterSequence: number,
  ): Promise<void> {
    const corsHeaders = copyCorsHeaders(reply);
    reply.hijack();

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...corsHeaders,
    });

    const socketAbort = new AbortController();
    const onClose = () => {
      if (!reply.raw.writableFinished) {
        socketAbort.abort('socket_closed');
      }
    };
    reply.raw.on('close', onClose);

    const keepaliveTimer = setInterval(() => {
      if (!reply.raw.writableEnded && !socketAbort.signal.aborted) {
        reply.raw.write(': ping\n\n');
      }
    }, RAG_CONFIG.streamKeepaliveMs);

    try {
      for await (const evt of this.chatService.tailGenerationStream(
        generationId,
        afterSequence,
        socketAbort.signal,
      )) {
        if (reply.raw.writableEnded || socketAbort.signal.aborted) {
          break;
        }
        reply.raw.write(
          `id: ${evt.sequence}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`,
        );
      }
    } finally {
      clearInterval(keepaliveTimer);
      reply.raw.off('close', onClose);
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    }
  }
}
