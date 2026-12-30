import { Body, Controller, Get, Patch } from '@nestjs/common';
import { updateMeRequestSchema, type MeResponse, type UpdateMeRequest } from '@ai-companion/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { UsersService } from './users.service.js';

@Controller('me')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  getMe(@CurrentUser() currentUser: AuthenticatedUser): Promise<MeResponse> {
    return this.usersService.getMe(currentUser.userId);
  }

  @Patch()
  updateMe(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body({ schema: updateMeRequestSchema }) body: UpdateMeRequest,
  ): Promise<MeResponse> {
    return this.usersService.updateMe(currentUser.userId, body);
  }
}
