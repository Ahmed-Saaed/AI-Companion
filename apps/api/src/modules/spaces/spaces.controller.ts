import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  createSpaceRequestSchema,
  listSpacesQuerySchema,
  spaceIdParamSchema,
  updateSpaceRequestSchema,
  type CreateSpaceRequest,
  type ListSpacesQuery,
  type ListSpacesResponse,
  type SpaceIdParam,
  type SpaceResponse,
  type UpdateSpaceRequest,
} from '@ai-companion/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { SpacesService } from './spaces.service.js';

@Controller('spaces')
export class SpacesController {
  constructor(private readonly spacesService: SpacesService) {}

  @Get()
  listSpaces(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query({ schema: listSpacesQuerySchema }) query: ListSpacesQuery,
  ): Promise<ListSpacesResponse> {
    return this.spacesService.listSpaces(currentUser.userId, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createSpace(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body({ schema: createSpaceRequestSchema }) body: CreateSpaceRequest,
  ): Promise<SpaceResponse> {
    return this.spacesService.createSpace(currentUser.userId, body);
  }

  @Get(':spaceId')
  getSpace(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
  ): Promise<SpaceResponse> {
    return this.spacesService.getSpaceById(currentUser.userId, params.spaceId);
  }

  @Patch(':spaceId')
  updateSpace(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Body({ schema: updateSpaceRequestSchema }) body: UpdateSpaceRequest,
  ): Promise<SpaceResponse> {
    return this.spacesService.updateSpace(currentUser.userId, params.spaceId, body);
  }

  @Post(':spaceId/archive')
  @HttpCode(HttpStatus.OK)
  archiveSpace(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
  ): Promise<SpaceResponse> {
    return this.spacesService.archiveSpace(currentUser.userId, params.spaceId);
  }

  @Post(':spaceId/restore')
  @HttpCode(HttpStatus.OK)
  restoreSpace(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
  ): Promise<SpaceResponse> {
    return this.spacesService.restoreSpace(currentUser.userId, params.spaceId);
  }
}
