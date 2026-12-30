import { Body, Controller, Get, HttpCode, Patch, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  registerPushTokenRequestSchema,
  unregisterPushTokenRequestSchema,
  updateMeRequestSchema,
  type MeResponse,
  type RegisterPushTokenRequest,
  type RegisterPushTokenResponse,
  type UnregisterPushTokenRequest,
  type UnregisterPushTokenResponse,
  type UpdateMeRequest,
} from '@ai-companion/shared';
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

  @Put('push-tokens')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  registerPushToken(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body({ schema: registerPushTokenRequestSchema }) body: RegisterPushTokenRequest,
  ): Promise<RegisterPushTokenResponse> {
    return this.usersService.registerPushToken(currentUser.userId, body);
  }

  @Post('push-tokens/unregister')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  unregisterPushToken(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body({ schema: unregisterPushTokenRequestSchema }) body: UnregisterPushTokenRequest,
  ): Promise<UnregisterPushTokenResponse> {
    return this.usersService.unregisterPushToken(currentUser.userId, body);
  }
}
