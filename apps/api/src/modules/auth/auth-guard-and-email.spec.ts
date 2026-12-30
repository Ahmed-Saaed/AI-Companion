import { describe, expect, it } from 'vitest';
import { ConsoleEmailSenderStub } from '../../infrastructure/email/console-email-sender.stub.js';
import { renderPasswordResetEmail } from '../../infrastructure/email/email-templates.js';
import { resolvePreferredLanguageFromHeaders } from './user-provisioning.service.js';

describe('Feature 5 offline auth helpers and EmailSenderPort boundaries', () => {
  it('resolves preferred language from X-App-Language and Accept-Language headers cleanly', () => {
    expect(resolvePreferredLanguageFromHeaders({ 'x-app-language': 'ar' })).toBe('ar');
    expect(resolvePreferredLanguageFromHeaders({ 'x-app-language': 'en' })).toBe('en');
    expect(resolvePreferredLanguageFromHeaders({ 'accept-language': 'ar-EG,ar;q=0.9' })).toBe('ar');
    expect(resolvePreferredLanguageFromHeaders({ 'accept-language': 'fr-FR' })).toBe('en');
    expect(resolvePreferredLanguageFromHeaders(undefined)).toBe('en');
  });

  it('renders escaped bilingual EN and AR password reset templates and blocks ConsoleEmailSenderStub in production', async () => {
    const url =
      'https://api.example.com/api/auth/reset-password/tok_1?callbackURL=ai-companion://reset-password&x=<script>';
    const enEmail = renderPasswordResetEmail(url, 'en');
    expect(enEmail.subject).toContain('Reset');
    expect(enEmail.html).toContain('dir="ltr"');
    expect(enEmail.html).not.toContain('<script>');

    const arEmail = renderPasswordResetEmail(url, 'ar');
    expect(arEmail.subject).toContain('إعادة تعيين');
    expect(arEmail.html).toContain('dir="rtl"');
    expect(arEmail.html).not.toContain('<script>');

    const prodStub = new ConsoleEmailSenderStub('production');
    await expect(
      prodStub.sendPasswordReset({
        toEmail: 'reader@example.com',
        resetUrl: url,
        language: 'en',
      }),
    ).rejects.toThrow(/production/);
  });
});
