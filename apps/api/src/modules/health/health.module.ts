import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { InfrastructureStubsModule } from '../../infrastructure/stubs/infrastructure-stubs.module.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [
    TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 1000 }),
    InfrastructureStubsModule,
  ],
  controllers: [HealthController],
})
export class HealthModule {}
