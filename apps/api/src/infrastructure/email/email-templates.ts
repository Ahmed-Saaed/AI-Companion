/**
 * WHY BILINGUAL PASSWORD RESET TEMPLATES LIVE IN ONE PURE MODULE:
 * Both ResendEmailSenderAdapter and tests render identical English (LTR) and Arabic (RTL)
 * copy with HTML-escaped reset URLs so transactional emails never leak raw markup.
 */
import type { SupportedUiLanguage } from '@ai-companion/shared';

export interface RenderedPasswordResetEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderPasswordResetEmail(
  resetUrl: string,
  language: SupportedUiLanguage,
): RenderedPasswordResetEmail {
  const safeUrl = escapeHtml(resetUrl);

  if (language === 'ar') {
    return {
      subject: 'إعادة تعيين كلمة المرور — AI Companion',
      text: [
        'مرحباً،',
        '',
        'تلقينا طلباً لإعادة تعيين كلمة المرور الخاصة بحسابك في AI Companion.',
        'افتح الرابط التالي من هاتفك لاختيار كلمة مرور جديدة (صالح لمدة ساعة واحدة):',
        resetUrl,
        '',
        'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة بأمان.',
      ].join('\n'),
      html: [
        '<div dir="rtl" style="font-family: system-ui, -apple-system, sans-serif; color: #1E242B; line-height: 1.7;">',
        '<h2 style="color: #2F5D50;">إعادة تعيين كلمة المرور</h2>',
        '<p>تلقينا طلباً لإعادة تعيين كلمة المرور الخاصة بحسابك في AI Companion.</p>',
        `<p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#2F5D50;color:#FFFFFF;text-decoration:none;border-radius:8px;font-weight:600;">إعادة تعيين كلمة المرور</a></p>`,
        '<p style="color:#596370;font-size:13px;">هذا الرابط صالح لمدة ساعة واحدة. إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة بأمان.</p>',
        '</div>',
      ].join(''),
    };
  }

  return {
    subject: 'Reset your AI Companion password',
    text: [
      'Hello,',
      '',
      'We received a request to reset your AI Companion password.',
      'Open the link below on your device to choose a new password (valid for 1 hour):',
      resetUrl,
      '',
      'If you did not request this, you can safely ignore this email.',
    ].join('\n'),
    html: [
      '<div dir="ltr" style="font-family: system-ui, -apple-system, sans-serif; color: #1E242B; line-height: 1.6;">',
      '<h2 style="color: #2F5D50;">Reset your password</h2>',
      '<p>We received a request to reset your AI Companion password.</p>',
      `<p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#2F5D50;color:#FFFFFF;text-decoration:none;border-radius:8px;font-weight:600;">Reset password</a></p>`,
      '<p style="color:#596370;font-size:13px;">This link expires in 1 hour. If you did not request this, you can safely ignore this email.</p>',
      '</div>',
    ].join(''),
  };
}
