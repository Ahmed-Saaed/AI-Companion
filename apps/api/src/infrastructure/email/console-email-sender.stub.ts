/**
 * WHY ConsoleEmailSenderStub IS EXPLICITLY FORBIDDEN IN PRODUCTION:
 * Logging password reset URLs is convenient for local development and automated tests,
 * but emitting plaintext reset tokens into production log aggregators would allow log
 * readers to hijack accounts. This stub throws if ever invoked when NODE_ENV=production.
 */
import { Logger } from '@nestjs/common';
import type { EmailSenderPort, SendPasswordResetEmailInput } from '../ports/index.js';
import { renderPasswordResetEmail } from './email-templates.js';

export class ConsoleEmailSenderStub implements EmailSenderPort {
  private readonly logger = new Logger(ConsoleEmailSenderStub.name);

  constructor(private readonly nodeEnv: 'development' | 'test' | 'production') {}

  async sendPasswordReset(input: SendPasswordResetEmailInput): Promise<void> {
    if (this.nodeEnv === 'production') {
      throw new Error('ConsoleEmailSenderStub cannot be used in production');
    }

    const rendered = renderPasswordResetEmail(input.resetUrl, input.language);
    this.logger.log('Local dev password reset link generated (stub)', {
      language: input.language,
      subject: rendered.subject,
      resetUrl: input.resetUrl,
    });
  }
}
