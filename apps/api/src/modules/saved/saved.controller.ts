import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  createSavedItemRequestSchema,
  listSavedItemsQuerySchema,
  savedItemIdParamSchema,
  updateSavedItemRequestSchema,
  type CreateSavedItemRequest,
  type CreateSavedItemResponse,
  type DeleteSavedItemResponse,
  type ListSavedItemsQuery,
  type ListSavedItemsResponse,
  type SavedItemIdParam,
  type SavedItemResponse,
  type UpdateSavedItemRequest,
} from '@ai-companion/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { SavedService } from './saved.service.js';

@Controller('saved-items')
export class SavedController {
  constructor(private readonly savedService: SavedService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listSavedItems(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query({ schema: listSavedItemsQuerySchema }) query: ListSavedItemsQuery,
  ): Promise<ListSavedItemsResponse> {
    return this.savedService.listSavedItems(currentUser.userId, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createSavedItem(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body({ schema: createSavedItemRequestSchema }) body: CreateSavedItemRequest,
  ): Promise<CreateSavedItemResponse> {
    return this.savedService.createSavedItem(currentUser.userId, body);
  }

  @Patch(':savedItemId')
  @HttpCode(HttpStatus.OK)
  updateSavedItem(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: savedItemIdParamSchema }) params: SavedItemIdParam,
    @Body({ schema: updateSavedItemRequestSchema }) body: UpdateSavedItemRequest,
  ): Promise<SavedItemResponse> {
    return this.savedService.updateSavedItem(currentUser.userId, params.savedItemId, body);
  }

  @Delete(':savedItemId')
  @HttpCode(HttpStatus.OK)
  deleteSavedItem(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: savedItemIdParamSchema }) params: SavedItemIdParam,
  ): Promise<DeleteSavedItemResponse> {
    return this.savedService.deleteSavedItem(currentUser.userId, params.savedItemId);
  }
}
