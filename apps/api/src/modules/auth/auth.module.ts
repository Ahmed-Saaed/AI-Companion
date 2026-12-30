import { Global, Module } from '@nestjs/common';
import { InfrastructureStubsModule } from '../../infrastructure/stubs/infrastructure-stubs.module.js';
import { AuthGuard } from './auth.guard.js';
import { BetterAuthService } from './better-auth.service.js';
import { UserProvisioningService } from './user-provisioning.service.js';

@Global()
@Module({
  imports: [InfrastructureStubsModule],
  providers: [UserProvisioningService, BetterAuthService, AuthGuard],
  exports: [UserProvisioningService, BetterAuthService, AuthGuard],
})
export class AuthModule {}
