import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SEARCH_CONFIG,
  searchSpaceRequestSchema,
  spaceIdParamSchema,
  type SearchSpaceRequest,
  type SearchSpaceResponse,
  type SpaceIdParam,
} from '@ai-companion/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { SearchService } from './search.service.js';

@Controller('spaces/:spaceId/search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: SEARCH_CONFIG.searchRateLimitPerMinute, ttl: 60_000 } })
  async searchSpace(
    @CurrentUser() user: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Body({ schema: searchSpaceRequestSchema }) body: SearchSpaceRequest,
  ): Promise<SearchSpaceResponse> {
    return this.searchService.searchSpace(user.userId, params.spaceId, body);
  }
}
