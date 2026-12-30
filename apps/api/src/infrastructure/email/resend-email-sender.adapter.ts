/**
 * WHY ResendEmailSenderAdapter USES AbortSignal.timeout(10_000):
 * Password reset delivery runs asynchronously outside the HTTP response critical path,
 * but an unbounded socket hang against an external mail API could still leak Node.js
 * sockets and memory under outage. Capping every call at 10 seconds bounds failure cleanly.
 */
import type { EmailSenderPort, SendPasswordResetEmailInput } from '../ports/index.js';
import { renderPasswordResetEmail } from './email-templates.js';

export class ResendEmailSenderAdapter implements EmailSenderPort {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
  ) {}

  async sendPasswordReset(input: SendPasswordResetEmailInput): Promise<void> {
    const rendered = renderPasswordResetEmail(input.resetUrl, input.language);

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [input.toEmail],
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Resend API rejected password reset email with HTTP ${response.status}`);
    }
  }
}
