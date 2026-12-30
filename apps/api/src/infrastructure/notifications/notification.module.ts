import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../config/env.schema.js';
import { NOTIFICATION_PORT, type NotificationPort } from '../ports/index.js';
import { ExpoPushNotificationAdapter } from './expo-push-notification.adapter.js';

function createStubNotificationAdapter(): NotificationPort {
  return {
    async sendPushNotifications() {
      return { invalidTokens: [] };
    },
  };
}

@Global()
@Module({
  providers: [
    {
      provide: NOTIFICATION_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): NotificationPort => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        if (adapterMode === 'stub') {
          return createStubNotificationAdapter();
        }
        const accessToken = config.get('EXPO_ACCESS_TOKEN', { infer: true });
        return new ExpoPushNotificationAdapter(accessToken);
      },
    },
  ],
  exports: [NOTIFICATION_PORT],
})
export class NotificationModule {}
