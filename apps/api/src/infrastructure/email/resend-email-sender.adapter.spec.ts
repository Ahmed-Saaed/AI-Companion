import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResendEmailSenderAdapter } from './resend-email-sender.adapter.js';

describe('ResendEmailSenderAdapter transactional password reset delivery (Spec 0004 AC-6)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches localized Arabic reset email with Bearer auth and AbortSignal timeout', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: 'email_1' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new ResendEmailSenderAdapter(
      're_secret_test_key',
      'AI Companion <no-reply@aicompanion.example.com>',
    );

    await adapter.sendPasswordReset({
      toEmail: 'reader@example.com',
      resetUrl:
        'https://api.example.com/api/auth/reset-password/tok?callbackURL=ai-companion://reset-password',
      language: 'ar',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer re_secret_test_key',
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const body = JSON.parse(String(init.body)) as { to: string[]; subject: string; html: string };
    expect(body.to).toEqual(['reader@example.com']);
    expect(body.subject).toContain('إعادة تعيين');
    expect(body.html).toContain('dir="rtl"');
  });

  it('throws a sanitized error without leaking the Resend API key on HTTP failure', async () => {
    const fetchMock = vi.fn(async () => new Response('Bad Gateway', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new ResendEmailSenderAdapter(
      're_super_secret_do_not_leak',
      'AI Companion <no-reply@aicompanion.example.com>',
    );

    try {
      await adapter.sendPasswordReset({
        toEmail: 'reader@example.com',
        resetUrl: 'https://api.example.com/reset',
        language: 'en',
      });
      expect.fail('Expected error on HTTP 502');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('502');
      expect((error as Error).message).not.toContain('re_super_secret_do_not_leak');
    }
  });
});
