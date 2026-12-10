import type { EmailMessage } from './email-provider';

/** What a template produces; the caller adds `to`. */
export type EmailContent = Omit<EmailMessage, 'to'>;

/** A reset link's lifetime, in minutes (globals: 30 minutes, single use). */
export const RESET_LINK_MINUTES = 30;

type Lang = 'ar' | 'en';

/** The recipient's `users.locale`; anything but `en` reads Arabic, the app's default locale. */
const langOf = (locale: string): Lang => (locale === 'en' ? 'en' : 'ar');

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Plain HTML: one block of paragraphs in the recipient's direction, no images, no tracking. */
function html(lang: Lang, paragraphs: string[]): string {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const body = paragraphs.map((p) => `<p>${p}</p>`).join('\n');
  return `<!DOCTYPE html>\n<html lang="${lang}" dir="${dir}">\n<body style="font-family: sans-serif; line-height: 1.5;">\n${body}\n</body>\n</html>\n`;
}

/**
 * M8 Task 11: the forgot-password email. Carries the link (`${PUBLIC_WEB_URL}/reset-password?token=...`)
 * and its 30-minute, single-use validity. The link is the secret: never log what this returns.
 */
export function passwordResetEmail(locale: string, link: string): EmailContent {
  const lang = langOf(locale);
  const href = escapeHtml(link);
  if (lang === 'en') {
    return {
      subject: 'Reset your Raseed password',
      text: [
        'Someone asked to reset the password of your Raseed account.',
        'Open this link to choose a new password:',
        link,
        `The link works for ${RESET_LINK_MINUTES} minutes, and only once.`,
        'If you did not ask for this, ignore this email: your password stays the same.',
      ].join('\n\n'),
      html: html('en', [
        'Someone asked to reset the password of your Raseed account.',
        `<a href="${href}">Choose a new password</a>`,
        `Or copy this link into your browser:<br>${href}`,
        `The link works for ${RESET_LINK_MINUTES} minutes, and only once.`,
        'If you did not ask for this, ignore this email: your password stays the same.',
      ]),
    };
  }
  return {
    subject: 'إعادة تعيين كلمة المرور في رصيد',
    text: [
      'طلب أحدهم إعادة تعيين كلمة المرور لحسابك في رصيد.',
      'افتح هذا الرابط لاختيار كلمة مرور جديدة:',
      link,
      `يعمل الرابط لمدة ${RESET_LINK_MINUTES} دقيقة، ولمرة واحدة فقط.`,
      'إذا لم تطلب ذلك فتجاهل هذه الرسالة، ولن تتغير كلمة المرور.',
    ].join('\n\n'),
    html: html('ar', [
      'طلب أحدهم إعادة تعيين كلمة المرور لحسابك في رصيد.',
      `<a href="${href}">اختر كلمة مرور جديدة</a>`,
      `أو انسخ هذا الرابط في المتصفح:<br><span dir="ltr">${href}</span>`,
      `يعمل الرابط لمدة ${RESET_LINK_MINUTES} دقيقة، ولمرة واحدة فقط.`,
      'إذا لم تطلب ذلك فتجاهل هذه الرسالة، ولن تتغير كلمة المرور.',
    ]),
  };
}

/** M8 Task 11 (R10): sent after a reset link was used. Every device was signed out. */
export function passwordChangedEmail(locale: string): EmailContent {
  const lang = langOf(locale);
  if (lang === 'en') {
    const lines = [
      'The password of your Raseed account was just changed, and every device was signed out.',
      "If this wasn't you, contact your company's administrator right away.",
    ];
    return { subject: 'Your Raseed password was changed', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const lines = [
    'تم تغيير كلمة المرور لحسابك في رصيد للتو، وسُجّل خروجك من جميع الأجهزة.',
    'إذا لم تكن أنت من فعل ذلك، فتواصل مع مسؤول شركتك فورًا.',
  ];
  return { subject: 'تم تغيير كلمة المرور في رصيد', text: lines.join('\n\n'), html: html('ar', lines.map(escapeHtml)) };
}
