import { EMAIL_VERIFICATION_LINK_HOURS, TRIAL_DAYS } from '@raseed/shared';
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

/**
 * M14 (D-110): sent after a manager (or the operator's CLI) turned the user's two-step sign-in off, the lost-phone
 * way back. Every device was signed out. No link: the way back is the ordinary sign-in, then Settings.
 */
export function mfaResetEmail(locale: string): EmailContent {
  const lang = langOf(locale);
  if (lang === 'en') {
    const lines = [
      'Two-step sign-in was just turned off for your Raseed account, and every device was signed out.',
      'You can sign in with your password alone now. To protect your account again, turn two-step sign-in back on in Settings.',
      "If you did not ask for this, contact your company's administrator right away.",
    ];
    return { subject: 'Two-step sign-in was turned off for your Raseed account', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const lines = [
    'تم للتو إيقاف التحقق بخطوتين لحسابك في رصيد، وسُجّل خروجك من جميع الأجهزة.',
    'يمكنك الآن تسجيل الدخول بكلمة المرور وحدها. لحماية حسابك مجددًا، فعّل التحقق بخطوتين من الإعدادات.',
    'إذا لم تطلب ذلك، فتواصل مع مسؤول شركتك فورًا.',
  ];
  return { subject: 'تم إيقاف التحقق بخطوتين لحسابك في رصيد', text: lines.join('\n\n'), html: html('ar', lines.map(escapeHtml)) };
}

/**
 * M11 Task 4 (gap 9, Ruling M11-e): the signup email's verification link
 * (`${PUBLIC_WEB_URL}/verify-email?token=...`), valid 48 hours and once. Verifying keeps the 7-day trial (a
 * signup that never verifies has 3 days). The link is the secret: never log what this returns.
 */
export function verifyEmailEmail(locale: string, link: string): EmailContent {
  const lang = langOf(locale);
  const href = escapeHtml(link);
  const hours = EMAIL_VERIFICATION_LINK_HOURS;
  if (lang === 'en') {
    return {
      subject: 'Verify your email for Raseed',
      text: [
        `Welcome to Raseed. Open this link to verify your email address and keep your ${TRIAL_DAYS}-day free trial:`,
        link,
        `The link works for ${hours} hours, and only once.`,
        'If you did not create a Raseed account, ignore this email.',
      ].join('\n\n'),
      html: html('en', [
        `Welcome to Raseed. Verify your email address to keep your ${TRIAL_DAYS}-day free trial.`,
        `<a href="${href}">Verify my email</a>`,
        `Or copy this link into your browser:<br>${href}`,
        `The link works for ${hours} hours, and only once.`,
        'If you did not create a Raseed account, ignore this email.',
      ]),
    };
  }
  return {
    subject: 'تحقق من بريدك الإلكتروني في رصيد',
    text: [
      `مرحبًا بك في رصيد. افتح هذا الرابط للتحقق من بريدك الإلكتروني والاحتفاظ بفترة التجربة المجانية لمدة ${TRIAL_DAYS} أيام:`,
      link,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم تنشئ حسابًا في رصيد فتجاهل هذه الرسالة.',
    ].join('\n\n'),
    html: html('ar', [
      `مرحبًا بك في رصيد. تحقق من بريدك الإلكتروني للاحتفاظ بفترة التجربة المجانية لمدة ${TRIAL_DAYS} أيام.`,
      `<a href="${href}">تحقق من بريدي الإلكتروني</a>`,
      `أو انسخ هذا الرابط في المتصفح:<br><span dir="ltr">${href}</span>`,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم تنشئ حسابًا في رصيد فتجاهل هذه الرسالة.',
    ]),
  };
}

/** What the lockout email states: the limit that was reached, the pause, and the refused attempt's IP when known. */
export interface AccountLockedFacts {
  attempts: number;
  minutes: number;
  ip?: string;
}

/** Arabic counted nouns: 1, 2, 3 to 10 (plural), 11 and up (singular accusative). Western digits. */
const arCount = (n: number, one: string, two: string, few: string, many: string): string =>
  n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`;

/**
 * M14 (O2, D-109): sent once per lock window when the per-account sign-in lock trips (AccountLockService). It
 * says what happened and the way out, and carries no link (a link in an unexpected security email is what a
 * phishing copy would carry). The IP of the refused attempt is in the body only, never the subject, which some
 * mail clients show on a locked screen.
 */
export function accountLockedEmail(locale: string, facts: AccountLockedFacts): EmailContent {
  const lang = langOf(locale);
  const { attempts, minutes, ip } = facts;
  if (lang === 'en') {
    const lines = [
      `Someone entered a wrong password for your Raseed account ${attempts} times. To protect it, signing in is paused for ${minutes} minutes.`,
      ...(ip ? [`The last attempt came from the IP address ${ip}.`] : []),
      'If this was you, wait and try again, or choose "Forgot password?" on the sign-in page.',
      "If this wasn't you, reset your password from \"Forgot password?\" on the sign-in page, and tell your company's administrator.",
    ];
    return { subject: 'Sign-in to your Raseed account is paused', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const tries = arCount(attempts, 'مرة واحدة', 'مرتين', 'مرات', 'مرة');
  const pause = arCount(minutes, 'دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة');
  const head = `أدخل أحدهم كلمة مرور خاطئة لحسابك في رصيد ${tries}. لحماية الحساب، أوقفنا تسجيل الدخول لمدة ${pause}.`;
  const tail = [
    'إذا كنت أنت، فانتظر ثم حاول مرة أخرى، أو اختر «نسيت كلمة المرور؟» في صفحة تسجيل الدخول.',
    'إذا لم تكن أنت، فأعد تعيين كلمة المرور من «نسيت كلمة المرور؟» في صفحة تسجيل الدخول، وأبلغ مسؤول شركتك.',
  ];
  const ipLead = 'جاءت المحاولة الأخيرة من عنوان IP:';
  return {
    subject: 'تم إيقاف تسجيل الدخول إلى حسابك في رصيد مؤقتًا',
    text: [head, ...(ip ? [`${ipLead} ${ip}`] : []), ...tail].join('\n\n'),
    html: html('ar', [
      escapeHtml(head),
      ...(ip ? [`${escapeHtml(ipLead)} <span dir="ltr">${escapeHtml(ip)}</span>`] : []),
      ...tail.map(escapeHtml),
    ]),
  };
}
