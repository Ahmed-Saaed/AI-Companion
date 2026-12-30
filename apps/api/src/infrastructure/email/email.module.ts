import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../config/env.schema.js';
import { EMAIL_SENDER_PORT, type EmailSenderPort } from '../ports/index.js';
import { ConsoleEmailSenderStub } from './console-email-sender.stub.js';
import { ResendEmailSenderAdapter } from './resend-email-sender.adapter.js';

@Global()
@Module({
  providers: [
    {
      provide: EMAIL_SENDER_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): EmailSenderPort => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        const nodeEnv = config.get('NODE_ENV', { infer: true });
        const resendApiKey = config.get('RESEND_API_KEY', { infer: true });
        const fromAddress = config.get('EMAIL_FROM_ADDRESS', { infer: true });

        if (adapterMode === 'live' && (nodeEnv === 'production' || Boolean(resendApiKey))) {
          if (!resendApiKey) {
            throw new Error('RESEND_API_KEY is required in production live mode');
          }
          return new ResendEmailSenderAdapter(resendApiKey, fromAddress);
        }

        return new ConsoleEmailSenderStub(nodeEnv);
      },
    },
  ],
  exports: [EMAIL_SENDER_PORT],
})
export class EmailModule {}
