import { EMAIL_VERIFICATION_LINK_HOURS, GRACE_DAYS, TRIAL_DAYS } from '@raseed/shared';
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
      subject: 'Reset your Raseed Stock password',
      text: [
        'Someone asked to reset the password of your Raseed Stock account.',
        'Open this link to choose a new password:',
        link,
        `The link works for ${RESET_LINK_MINUTES} minutes, and only once.`,
        'If you did not ask for this, ignore this email: your password stays the same.',
      ].join('\n\n'),
      html: html('en', [
        'Someone asked to reset the password of your Raseed Stock account.',
        `<a href="${href}">Choose a new password</a>`,
        `Or copy this link into your browser:<br>${href}`,
        `The link works for ${RESET_LINK_MINUTES} minutes, and only once.`,
        'If you did not ask for this, ignore this email: your password stays the same.',
      ]),
    };
  }
  return {
    subject: 'إعادة تعيين كلمة المرور في رصيد ستوك',
    text: [
      'طلب أحدهم إعادة تعيين كلمة المرور لحسابك في رصيد ستوك.',
      'افتح هذا الرابط لاختيار كلمة مرور جديدة:',
      link,
      `يعمل الرابط لمدة ${RESET_LINK_MINUTES} دقيقة، ولمرة واحدة فقط.`,
      'إذا لم تطلب ذلك فتجاهل هذه الرسالة، ولن تتغير كلمة المرور.',
    ].join('\n\n'),
    html: html('ar', [
      'طلب أحدهم إعادة تعيين كلمة المرور لحسابك في رصيد ستوك.',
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
      'The password of your Raseed Stock account was just changed, and every device was signed out.',
      "If this wasn't you, contact your company's administrator right away.",
    ];
    return { subject: 'Your Raseed Stock password was changed', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const lines = [
    'تم تغيير كلمة المرور لحسابك في رصيد ستوك للتو، وسُجّل خروجك من جميع الأجهزة.',
    'إذا لم تكن أنت من فعل ذلك، فتواصل مع مسؤول شركتك فورًا.',
  ];
  return { subject: 'تم تغيير كلمة المرور في رصيد ستوك', text: lines.join('\n\n'), html: html('ar', lines.map(escapeHtml)) };
}

/**
 * M14 (D-110): sent after a manager (or the operator's CLI) turned the user's two-step sign-in off, the lost-phone
 * way back. Every device was signed out. No link: the way back is the ordinary sign-in, then Settings.
 */
export function mfaResetEmail(locale: string): EmailContent {
  const lang = langOf(locale);
  if (lang === 'en') {
    const lines = [
      'Two-step sign-in was just turned off for your Raseed Stock account, and every device was signed out.',
      'You can sign in with your password alone now. To protect your account again, turn two-step sign-in back on in Settings.',
      "If you did not ask for this, contact your company's administrator right away.",
    ];
    return { subject: 'Two-step sign-in was turned off for your Raseed Stock account', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const lines = [
    'تم للتو إيقاف التحقق بخطوتين لحسابك في رصيد ستوك، وسُجّل خروجك من جميع الأجهزة.',
    'يمكنك الآن تسجيل الدخول بكلمة المرور وحدها. لحماية حسابك مجددًا، فعّل التحقق بخطوتين من الإعدادات.',
    'إذا لم تطلب ذلك، فتواصل مع مسؤول شركتك فورًا.',
  ];
  return { subject: 'تم إيقاف التحقق بخطوتين لحسابك في رصيد ستوك', text: lines.join('\n\n'), html: html('ar', lines.map(escapeHtml)) };
}

/**
 * M11 Task 4 (gap 9, Ruling M11-e): the signup email's verification link
 * (`${PUBLIC_WEB_URL}/verify-email?token=...`), valid 48 hours and once. Verifying keeps the 7-day trial (a
 * signup that never verifies has 3 days). The link is the secret: never log what this returns.
 */
export function verifyEmailEmail(locale: string, link: string, changedBy?: { companyName: string }): EmailContent {
  const lang = langOf(locale);
  if (changedBy) return verifyChangedEmail(lang, link, changedBy.companyName);
  const href = escapeHtml(link);
  const hours = EMAIL_VERIFICATION_LINK_HOURS;
  if (lang === 'en') {
    return {
      subject: 'Verify your email for Raseed Stock',
      text: [
        `Welcome to Raseed Stock. Open this link to verify your email address and keep your ${TRIAL_DAYS}-day free trial:`,
        link,
        `The link works for ${hours} hours, and only once.`,
        'If you did not create a Raseed Stock account, ignore this email.',
      ].join('\n\n'),
      html: html('en', [
        `Welcome to Raseed Stock. Verify your email address to keep your ${TRIAL_DAYS}-day free trial.`,
        `<a href="${href}">Verify my email</a>`,
        `Or copy this link into your browser:<br>${href}`,
        `The link works for ${hours} hours, and only once.`,
        'If you did not create a Raseed Stock account, ignore this email.',
      ]),
    };
  }
  return {
    subject: 'تحقق من بريدك الإلكتروني في رصيد ستوك',
    text: [
      `مرحبًا بك في رصيد ستوك. افتح هذا الرابط للتحقق من بريدك الإلكتروني والاحتفاظ بفترة التجربة المجانية لمدة ${TRIAL_DAYS} أيام:`,
      link,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم تنشئ حسابًا في رصيد ستوك فتجاهل هذه الرسالة.',
    ].join('\n\n'),
    html: html('ar', [
      `مرحبًا بك في رصيد ستوك. تحقق من بريدك الإلكتروني للاحتفاظ بفترة التجربة المجانية لمدة ${TRIAL_DAYS} أيام.`,
      `<a href="${href}">تحقق من بريدي الإلكتروني</a>`,
      `أو انسخ هذا الرابط في المتصفح:<br><span dir="ltr">${href}</span>`,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم تنشئ حسابًا في رصيد ستوك فتجاهل هذه الرسالة.',
    ]),
  };
}

/**
 * M16 Task 5 (Ruling M16-h): the same verification link (`verifyEmailEmail` with `changedBy`), when a manager of the
 * company set this address on the account. It says who did, and nothing about a trial: the reader may be any user.
 * The company name is the tenant's own text, so it is escaped and, in the HTML, isolated (`<bdi>`).
 */
function verifyChangedEmail(lang: Lang, link: string, companyName: string): EmailContent {
  const href = escapeHtml(link);
  const company = `<bdi>${escapeHtml(companyName)}</bdi>`;
  const hours = EMAIL_VERIFICATION_LINK_HOURS;
  if (lang === 'en') {
    return {
      subject: 'Verify your new email for Raseed Stock',
      text: [
        `A manager of ${companyName} set this address as the sign-in email of your Raseed Stock account. Open this link to verify it:`,
        link,
        `The link works for ${hours} hours, and only once.`,
        'If you do not have a Raseed Stock account, ignore this email.',
      ].join('\n\n'),
      html: html('en', [
        `A manager of ${company} set this address as the sign-in email of your Raseed Stock account.`,
        `<a href="${href}">Verify my email</a>`,
        `Or copy this link into your browser:<br>${href}`,
        `The link works for ${hours} hours, and only once.`,
        'If you do not have a Raseed Stock account, ignore this email.',
      ]),
    };
  }
  return {
    subject: 'تحقق من بريدك الإلكتروني الجديد في رصيد ستوك',
    text: [
      `عيّن أحد مديري ${companyName} هذا العنوان بريدًا لتسجيل الدخول إلى حسابك في رصيد ستوك. افتح هذا الرابط للتحقق منه:`,
      link,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم يكن لديك حساب في رصيد ستوك فتجاهل هذه الرسالة.',
    ].join('\n\n'),
    html: html('ar', [
      `عيّن أحد مديري ${company} هذا العنوان بريدًا لتسجيل الدخول إلى حسابك في رصيد ستوك.`,
      `<a href="${href}">تحقق من بريدي الإلكتروني</a>`,
      `أو انسخ هذا الرابط في المتصفح:<br><span dir="ltr">${href}</span>`,
      `يعمل الرابط لمدة ${hours} ساعة، ولمرة واحدة فقط.`,
      'إذا لم يكن لديك حساب في رصيد ستوك فتجاهل هذه الرسالة.',
    ]),
  };
}

/**
 * M16 Task 5 (Ruling M16-h): sent to the OLD address when a manager changed a user's sign-in email. No link, and not
 * the new address (the old mailbox may no longer be the user's): only that it changed and who did it.
 */
export function emailChangedNoticeEmail(locale: string, companyName: string): EmailContent {
  const lang = langOf(locale);
  const company = `<bdi>${escapeHtml(companyName)}</bdi>`;
  if (lang === 'en') {
    const lead = 'Your sign-in email was changed by a manager of';
    const rest = 'Emails about your Raseed Stock account now go to the new address.';
    const tail = "If you did not expect this, contact your company's administrator right away.";
    return {
      subject: 'The sign-in email of your Raseed Stock account was changed',
      text: [`${lead} ${companyName}. ${rest}`, tail].join('\n\n'),
      html: html('en', [`${escapeHtml(lead)} ${company}. ${escapeHtml(rest)}`, escapeHtml(tail)]),
    };
  }
  const lead = 'غيّر أحد مديري';
  const mid = 'بريد تسجيل الدخول لحسابك في رصيد ستوك. تصل رسائل حسابك الآن إلى العنوان الجديد.';
  const tail = 'إذا لم تكن تتوقع ذلك، فتواصل مع مسؤول شركتك فورًا.';
  return {
    subject: 'تم تغيير بريد تسجيل الدخول لحسابك في رصيد ستوك',
    text: [`${lead} ${companyName} ${mid}`, tail].join('\n\n'),
    html: html('ar', [`${escapeHtml(lead)} ${company} ${escapeHtml(mid)}`, escapeHtml(tail)]),
  };
}

/**
 * M26 (T7): sent once, to the signup owner, when they verify the address the company signed up with. Transactional:
 * the getting-started guide's five steps, in its order, and the link to the getting-started guide (`helpUrl`, public, no secret in it), nothing else.
 */
export function welcomeEmail(locale: string, helpUrl: string): EmailContent {
  const href = escapeHtml(helpUrl);
  if (langOf(locale) === 'en') {
    const steps = [
      '1. Check the company settings: currency and time zone.',
      '2. Create your first project.',
      '3. Add your team.',
      '4. Add the items you stock.',
      '5. Record the first receipt.',
    ];
    const thanks = 'Thank you for verifying your email address. Here is how to get started:';
    const support = 'Questions? Open Help & support in the app.';
    return {
      subject: 'Welcome to Raseed Stock: your first steps',
      text: [thanks, steps.join('\n'), `The getting-started guide: ${helpUrl}`, support].join('\n\n'),
      html: html('en', [thanks, steps.join('<br>\n'), `<a href="${href}">The getting-started guide</a>`, support]),
    };
  }
  const steps = [
    '1. راجع إعدادات الشركة: العملة والمنطقة الزمنية.',
    '2. أنشئ أول مشروع.',
    '3. أضف فريقك.',
    '4. أضف الأصناف التي تخزّنها.',
    '5. سجّل أول استلام.',
  ];
  const thanks = 'شكرًا لتحققك من بريدك الإلكتروني. هذه خطواتك الأولى:';
  const support = 'لديك سؤال؟ افتح «المساعدة والدعم» في التطبيق.';
  return {
    subject: 'مرحبًا بك في رصيد ستوك: خطواتك الأولى',
    text: [thanks, steps.join('\n'), `دليل البدء: ${helpUrl}`, support].join('\n\n'),
    html: html('ar', [thanks, steps.join('<br>\n'), `<a href="${href}">دليل البدء</a>`, support]),
  };
}

/** M27 (D-198, plan ruling 7): an invite link's lifetime, in hours (72, single use). */
export const INVITE_LINK_HOURS = 72;

/**
 * M27 (D-198, plan rulings 7 and 10): sent once to a user a manager created with an email address. Carries the
 * set-password link (`${PUBLIC_WEB_URL}/reset-password?token=...&invite=1`), valid 72 hours and once, and the way back
 * when it has lapsed ("Forgot password?"). `companyName` is the customer's own text: escaped in the HTML. The link is
 * the secret: never log what this returns.
 */
export function inviteEmail(locale: string, facts: { link: string; companyName: string }): EmailContent {
  const { link, companyName } = facts;
  const href = escapeHtml(link);
  const name = escapeHtml(companyName);
  if (langOf(locale) === 'en') {
    const intro = `${companyName} has added you to Raseed Stock, its stock and inventory system.`;
    const lapse = `The link works for ${INVITE_LINK_HOURS} hours, and only once. After that, choose "Forgot password?" on the sign-in page, or ask your manager.`;
    const notYou = 'If you were not expecting this, ignore this email.';
    return {
      subject: `You have been invited to Raseed Stock by ${companyName}`,
      text: [intro, 'Open this link to set your password and sign in:', link, lapse, notYou].join('\n\n'),
      html: html('en', [
        `${name} has added you to Raseed Stock, its stock and inventory system.`,
        `<a href="${href}">Set your password</a>`,
        `Or copy this link into your browser:<br>${href}`,
        escapeHtml(lapse),
        escapeHtml(notYou),
      ]),
    };
  }
  const lapse = `يعمل الرابط لمدة ${INVITE_LINK_HOURS} ساعة، ولمرة واحدة فقط. بعد ذلك اختر «نسيت كلمة المرور؟» في صفحة تسجيل الدخول، أو اطلب ذلك من مديرك.`;
  const notYou = 'إذا لم تكن تنتظر هذه الرسالة فتجاهلها.';
  return {
    subject: `دعتك ${companyName} إلى رصيد ستوك`,
    text: [
      `أضافتك ${companyName} إلى رصيد ستوك، نظام المخزون الذي تستخدمه.`,
      'افتح هذا الرابط لتعيين كلمة المرور وتسجيل الدخول:',
      link,
      lapse,
      notYou,
    ].join('\n\n'),
    html: html('ar', [
      `أضافتك <bdi>${name}</bdi> إلى رصيد ستوك، نظام المخزون الذي تستخدمه.`,
      `<a href="${href}">عيّن كلمة المرور</a>`,
      `أو انسخ هذا الرابط في المتصفح:<br><span dir="ltr">${href}</span>`,
      escapeHtml(lapse),
      escapeHtml(notYou),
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
      `Someone entered a wrong password for your Raseed Stock account ${attempts} times. To protect it, signing in is paused for ${minutes} minutes.`,
      ...(ip ? [`The last attempt came from the IP address ${ip}.`] : []),
      'If this was you, wait and try again, or choose "Forgot password?" on the sign-in page.',
      "If this wasn't you, reset your password from \"Forgot password?\" on the sign-in page, and tell your company's administrator.",
    ];
    return { subject: 'Sign-in to your Raseed Stock account is paused', text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) };
  }
  const tries = arCount(attempts, 'مرة واحدة', 'مرتين', 'مرات', 'مرة');
  const pause = arCount(minutes, 'دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة');
  const head = `أدخل أحدهم كلمة مرور خاطئة لحسابك في رصيد ستوك ${tries}. لحماية الحساب، أوقفنا تسجيل الدخول لمدة ${pause}.`;
  const tail = [
    'إذا كنت أنت، فانتظر ثم حاول مرة أخرى، أو اختر «نسيت كلمة المرور؟» في صفحة تسجيل الدخول.',
    'إذا لم تكن أنت، فأعد تعيين كلمة المرور من «نسيت كلمة المرور؟» في صفحة تسجيل الدخول، وأبلغ مسؤول شركتك.',
  ];
  const ipLead = 'جاءت المحاولة الأخيرة من عنوان IP:';
  return {
    subject: 'تم إيقاف تسجيل الدخول إلى حسابك في رصيد ستوك مؤقتًا',
    text: [head, ...(ip ? [`${ipLead} ${ip}`] : []), ...tail].join('\n\n'),
    html: html('ar', [
      escapeHtml(head),
      ...(ip ? [`${escapeHtml(ipLead)} <span dir="ltr">${escapeHtml(ip)}</span>`] : []),
      ...tail.map(escapeHtml),
    ]),
  };
}

// ---------------------------------------------------------------- billing emails (M15, O4, O6, C20, D-125)
//
// Sent by the billing sweep (jobs/billing-sweep.ts) and, for the receipt, after a payment applies
// (billing/billing-notices.service.ts), to every active MANAGEMENT user with an email, each in their own `users.locale`.
// No link: the reader opens Raseed as they always do (a link in a billing email is what a phishing copy carries).
// Dates are the company-zone calendar day, YYYY-MM-DD; amounts are whole KES with thousands separators; Western digits
// in both languages. In the Arabic HTML a date, an invoice number or an amount sits in `<span dir="ltr">`.

/** The plan names the web shows (apps/web/src/locales/{en,ar}/billing.json `plans`). */
const PLAN_NAMES: Record<Lang, Record<string, string>> = {
  en: { BASIC: 'Basic', PROFESSIONAL: 'Professional', ENTERPRISE: 'Enterprise' },
  ar: { BASIC: 'الأساسية', PROFESSIONAL: 'الاحترافية', ENTERPRISE: 'المؤسسات' },
};

/** Whole KES with thousands separators and Western digits, whatever the runtime's locale data. */
const kesDigits = (amount: number): string => String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const kes = (lang: Lang, amount: number): string => (lang === 'en' ? `KES ${kesDigits(amount)}` : `${kesDigits(amount)} شلن كيني`);

/**
 * One piece of a line: plain text; `{ ltr }`, a token (date, number, amount) the Arabic HTML isolates in
 * `<span dir="ltr">`; or `{ href }`, a link the HTML makes an anchor (left-to-right in Arabic). Plain text carries each
 * as its bare value, with no isolation (the existing templates' convention).
 */
type Part = string | { ltr: string } | { href: string };
type ArPart = string | { ltr: string };

/** Text and HTML in `lang` from one list of lines of parts; every value is escaped once, in the HTML only. */
function partsBody(lang: Lang, lines: Part[][]): { text: string; html: string } {
  const plain = (p: Part): string => (typeof p === 'string' ? p : 'ltr' in p ? p.ltr : p.href);
  const marked = (p: Part): string => {
    if (typeof p === 'string') return escapeHtml(p);
    if ('ltr' in p) return lang === 'ar' ? `<span dir="ltr">${escapeHtml(p.ltr)}</span>` : escapeHtml(p.ltr);
    const href = escapeHtml(p.href);
    return lang === 'ar' ? `<a href="${href}" dir="ltr">${href}</a>` : `<a href="${href}">${href}</a>`;
  };
  return {
    text: lines.map((parts) => parts.map(plain).join('')).join('\n\n'),
    html: html(lang, lines.map((parts) => parts.map(marked).join(''))),
  };
}

/** Arabic text and HTML from one list of lines (`partsBody`), for the billing notices. */
function arBody(lines: ArPart[][]): { text: string; html: string } {
  return partsBody('ar', lines);
}

const enBody = (subject: string, lines: string[]): EmailContent => ({ subject, text: lines.join('\n\n'), html: html('en', lines.map(escapeHtml)) });

const EN_WHERE_TO_PAY = 'To pay, sign in to Raseed Stock and open Billing.';
const AR_WHERE_TO_PAY = 'للدفع، سجّل الدخول إلى رصيد ستوك وافتح صفحة الفوترة.';

/** O6: the trial ends in 2 days or less (TRIAL_ENDING). `endsOn` is the company-zone day the trial ends. */
export function trialEndingEmail(locale: string, facts: { endsOn: string }): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Your Raseed Stock free trial ends soon', [
      `Your company's free trial of Raseed Stock ends on ${facts.endsOn}.`,
      'Choose a plan and pay before then to keep adding and changing records. After the trial your data stays, but the account becomes read-only until you pay.',
      EN_WHERE_TO_PAY,
    ]);
  }
  return {
    subject: 'تنتهي فترة التجربة المجانية في رصيد ستوك قريبًا',
    ...arBody([
      ['تنتهي فترة التجربة المجانية لشركتك في رصيد ستوك في ', { ltr: facts.endsOn }, '.'],
      ['اختر خطة وادفع قبل ذلك لتواصل إضافة السجلات وتعديلها. بعد انتهاء التجربة تبقى بياناتك محفوظة، لكن الحساب يصبح للقراءة فقط حتى تدفع.'],
      [AR_WHERE_TO_PAY],
    ]),
  };
}

/** O6: the paid period ends in 7 days (RENEWAL_DUE_7) or in 1 day (RENEWAL_DUE_1). `endsOn`: the company-zone day. */
export function renewalDueEmail(locale: string, days: 7 | 1, facts: { endsOn: string }): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody(days === 7 ? 'Your Raseed Stock subscription renews in 7 days' : 'Your Raseed Stock subscription renews tomorrow', [
      `Your company's Raseed Stock subscription is paid until ${facts.endsOn}.`,
      `Renew it before then to keep working without a break. If it is not renewed, you have ${GRACE_DAYS} days of grace, then the account becomes read-only until you pay.`,
      EN_WHERE_TO_PAY,
    ]);
  }
  return {
    subject: days === 7 ? 'يتجدد اشتراكك في رصيد ستوك بعد 7 أيام' : 'يتجدد اشتراكك في رصيد ستوك غدًا',
    ...arBody([
      ['اشتراك شركتك في رصيد ستوك مدفوع حتى ', { ltr: facts.endsOn }, '.'],
      [`جدّد الاشتراك قبل ذلك لتواصل العمل دون انقطاع. إذا لم يُجدَّد فلديك مهلة ${arCount(GRACE_DAYS, 'يوم واحد', 'يومين', 'أيام', 'يومًا')}، ثم يصبح الحساب للقراءة فقط حتى تدفع.`],
      [AR_WHERE_TO_PAY],
    ]),
  };
}

/**
 * M31 (D-202): RENEWAL_DUE_7 for a company whose card Paddle charges: nothing to do, unless they want to stop. No amount:
 * Paddle adds the tax of the buyer's country, so its own receipt is the one that is right.
 */
export function cardRenewalEmail(locale: string, facts: { renewsOn: string }): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Your Raseed Stock subscription renews in 7 days', [
      `Your company's Raseed Stock subscription renews by itself on ${facts.renewsOn}. Paddle, which takes payments for Raseed Stock, will charge your saved card and email you the receipt.`,
      'You do not need to do anything. To change your card or stop the renewal, use the link in your last receipt from Paddle, before that day.',
    ]);
  }
  return {
    subject: 'يتجدد اشتراكك في رصيد ستوك بعد 7 أيام',
    ...arBody([
      ['يتجدد اشتراك شركتك في رصيد ستوك تلقائيًا في ', { ltr: facts.renewsOn }, '. ستخصم Paddle، التي تتولى تحصيل مدفوعات رصيد ستوك، المبلغ من بطاقتك المحفوظة وترسل إليك الإيصال بالبريد الإلكتروني.'],
      ['لا يلزمك فعل أي شيء. لتغيير البطاقة أو إيقاف التجديد، استخدم الرابط الموجود في آخر إيصال من Paddle قبل ذلك اليوم.'],
    ]),
  };
}

/**
 * D-208: once per grace period (GRACE_DAY), when Paddle could not charge the card for the renewal. `readOnlyOn`: the
 * company-zone day grace ends. Paddle may retry on its own, so it says when to ignore this. No amount, as above.
 */
export function cardFailedEmail(locale: string, facts: { readOnlyOn: string }): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Your card payment for Raseed Stock failed', [
      "Paddle, which takes payments for Raseed Stock, could not charge your saved card to renew your company's subscription. You can keep working for now.",
      `If it is still unpaid on ${facts.readOnlyOn}, the account becomes read-only until you pay. Your data is never deleted.`,
      'To pay, sign in to Raseed Stock, open Billing and choose Update card and pay. Paddle may also try the card again: if the payment has gone through since, you do not need to do anything.',
    ]);
  }
  return {
    subject: 'لم تنجح دفعة بطاقتك لاشتراك رصيد ستوك',
    ...arBody([
      ['لم تتمكن Paddle، التي تتولى تحصيل مدفوعات رصيد ستوك، من خصم مبلغ تجديد اشتراك شركتك من بطاقتك المحفوظة. يمكنك مواصلة العمل في الوقت الحالي.'],
      ['إذا بقي المبلغ غير مدفوع في ', { ltr: facts.readOnlyOn }, '، يصبح الحساب للقراءة فقط حتى تدفع. لا تُحذف بياناتك أبدًا.'],
      ['للدفع، سجّل الدخول إلى رصيد ستوك وافتح صفحة الفوترة واختر «تحديث البطاقة والدفع». قد تحاول Paddle الخصم من البطاقة مرة أخرى: إذا نجحت الدفعة منذ ذلك الحين فلا يلزمك فعل أي شيء.'],
    ]),
  };
}

/** O6: daily while the subscription is in grace (GRACE_DAY). `readOnlyOn`: the company-zone day grace ends. No amount in the subject. */
export function graceDayEmail(locale: string, facts: { readOnlyOn: string }): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Your Raseed Stock subscription has not been renewed', [
      "Your company's Raseed Stock subscription has ended and has not been renewed. You can keep working during the grace period.",
      `On ${facts.readOnlyOn} the account becomes read-only until you pay. Your data is never deleted.`,
      EN_WHERE_TO_PAY,
    ]);
  }
  return {
    subject: 'لم يُجدَّد اشتراكك في رصيد ستوك',
    ...arBody([
      ['انتهى اشتراك شركتك في رصيد ستوك ولم يُجدَّد بعد. يمكنك مواصلة العمل خلال فترة المهلة.'],
      ['في ', { ltr: facts.readOnlyOn }, ' يصبح الحساب للقراءة فقط حتى تدفع. لا تُحذف بياناتك أبدًا.'],
      [AR_WHERE_TO_PAY],
    ]),
  };
}

/** O6: once, when the account goes read-only (READ_ONLY). No amount in the subject. */
export function readOnlyEmail(locale: string): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Your Raseed Stock account is now read-only', [
      "Your company's Raseed Stock account is now read-only: everyone can still sign in, view and print, but nothing can be added or changed.",
      'Your data is kept and never deleted. Paying makes the account fully usable again at once.',
      EN_WHERE_TO_PAY,
    ]);
  }
  return {
    subject: 'أصبح حسابك في رصيد ستوك للقراءة فقط',
    ...arBody([
      ['أصبح حساب شركتك في رصيد ستوك للقراءة فقط: يمكن للجميع تسجيل الدخول والاطلاع والطباعة، لكن لا يمكن إضافة أي شيء أو تعديله.'],
      ['بياناتك محفوظة ولا تُحذف أبدًا. بمجرد الدفع يعود الحساب إلى العمل الكامل فورًا.'],
      [AR_WHERE_TO_PAY],
    ]),
  };
}

/**
 * M18 (audit-21 item 21, ruling M18-g, D-168): sent to each manager when the company cancels. `endsOn` is the
 * company-zone day a scheduled cancel takes effect, or null when it took effect at once (TRIALING, GRACE, READ_ONLY).
 * No support address: the app's Help & support carries it (M18-e is web-only).
 */
export function cancellationEmail(locale: string, facts: { endsOn: string | null }): EmailContent {
  const { endsOn } = facts;
  if (langOf(locale) === 'en') {
    const support = 'Questions? Open Help & support in the app.';
    if (endsOn !== null) {
      return enBody('Your Raseed Stock subscription is set to end', [
        `Your company's Raseed Stock subscription has been cancelled. It stays fully usable until ${endsOn}; on that day the account becomes read-only.`,
        'Your data is kept and never deleted. Once the subscription ends, everyone can still sign in, view and print, but nothing can be added or changed.',
        `Changed your mind? Before ${endsOn}, sign in, open Billing and choose Undo cancellation. After that, you can subscribe again from Billing at any time.`,
        support,
      ]);
    }
    return enBody('Your Raseed Stock subscription has been cancelled', [
      "Your company's Raseed Stock subscription was cancelled today, and the account is now read-only.",
      'Your data is kept and never deleted. Everyone can still sign in, view and print, but nothing can be added or changed.',
      'To use Raseed Stock fully again, sign in, open Billing and choose a plan; the account is usable again as soon as you pay.',
      support,
    ]);
  }
  const support: ArPart[] = ['لديك سؤال؟ افتح «المساعدة والدعم» في التطبيق.'];
  if (endsOn !== null) {
    return {
      subject: 'اشتراكك في رصيد ستوك مُعدّ للانتهاء',
      ...arBody([
        ['أُلغي اشتراك شركتك في رصيد ستوك. يبقى الحساب قابلًا للاستخدام الكامل حتى ', { ltr: endsOn }, '، وفي ذلك اليوم يصبح للقراءة فقط.'],
        ['بياناتك محفوظة ولا تُحذف أبدًا. بعد انتهاء الاشتراك يمكن للجميع تسجيل الدخول والاطلاع والطباعة، لكن لا يمكن إضافة أي شيء أو تعديله.'],
        ['غيّرت رأيك؟ قبل ', { ltr: endsOn }, '، سجّل الدخول وافتح صفحة الفوترة واختر «التراجع عن الإلغاء». وبعد ذلك يمكنك الاشتراك من جديد من صفحة الفوترة في أي وقت.'],
        support,
      ]),
    };
  }
  return {
    subject: 'أُلغي اشتراكك في رصيد ستوك',
    ...arBody([
      ['أُلغي اشتراك شركتك في رصيد ستوك اليوم، وأصبح الحساب للقراءة فقط.'],
      ['بياناتك محفوظة ولا تُحذف أبدًا. يمكن للجميع تسجيل الدخول والاطلاع والطباعة، لكن لا يمكن إضافة أي شيء أو تعديله.'],
      ['لتعود إلى استخدام رصيد ستوك بالكامل، سجّل الدخول وافتح صفحة الفوترة واختر خطة؛ يعود الحساب إلى العمل بمجرد الدفع.'],
      support,
    ]),
  };
}

/** One price before and after a rise, whole KES. */
export interface KesChange {
  old: number;
  new: number;
}

/**
 * What a price notice states (O4, fix round 1): every KES price of the company's plan before and after the row — the
 * plan at each interval, and the extra seat and extra project (per month, as stored) — the company's own interval, and
 * the first day it pays the new prices. The email lists only the prices that change, the company's own interval first,
 * and says so when the company's own plan price does not change (a seat-only rise, or a rise of the other interval).
 */
export interface PriceChangeFacts {
  planId: string;
  interval: 'MONTHLY' | 'ANNUAL';
  monthly: KesChange;
  annual: KesChange;
  seat: KesChange;
  project: KesChange;
  /** M17c (P2, C2): the company-zone day the new prices take effect for this company (the price row's date for it). */
  priceDate: string;
  /**
   * The company-zone day of the first period the new prices apply to: its first renewal on or after `priceDate`,
   * projected from `periodEndsAt` by the interval. Stated as expected, not promised (the app shows the exact date).
   * Null while a cancel is scheduled (M18, owner ruling on B1, D-166): the company has no renewal to date, so the email
   * says instead that a renewal pays the new price.
   */
  reachesYouOn: string | null;
}

const changed = (c: KesChange): boolean => c.old !== c.new;

/** O4 (A4): the 30-day notice of a rise on the company's plan (PRICE_CHANGE). Exempt from the daily cap. */
export function priceChangeEmail(locale: string, facts: PriceChangeFacts): EmailContent {
  const lang = langOf(locale);
  const plan = PLAN_NAMES[lang][facts.planId] ?? facts.planId;
  const annual = facts.interval === 'ANNUAL';
  const own = annual ? facts.annual : facts.monthly;
  const other = annual ? facts.monthly : facts.annual;
  if (lang === 'en') {
    const per = (isAnnual: boolean) => (isAnnual ? 'year' : 'month');
    const billing = (isAnnual: boolean) => (isAnnual ? 'annual' : 'monthly');
    const from = (c: KesChange) => `from ${kes('en', c.old)} to ${kes('en', c.new)}`;
    return enBody('A change to your Raseed Stock price', [
      `Raseed Stock's prices for the ${plan} plan your company is on are changing:`,
      changed(own)
        ? `Your plan (${billing(annual)} billing): ${from(own)} a ${per(annual)}.`
        : `Your plan (${billing(annual)} billing) stays at ${kes('en', own.old)} a ${per(annual)}.`,
      ...(changed(other) ? [`The plan with ${billing(!annual)} billing: ${from(other)} a ${per(!annual)}.`] : []),
      ...(changed(facts.seat) ? [`An extra seat: ${from(facts.seat)} a month.`] : []),
      ...(changed(facts.project) ? [`An extra project: ${from(facts.project)} a month.`] : []),
      facts.reachesYouOn === null
        ? `The new price applies from your first renewal on or after ${facts.priceDate}. Your subscription is set to end; if you renew, the new price applies. The app will always show your exact date.`
        : `The new price applies from your first renewal on or after ${facts.priceDate}. For you, that's expected to be ${facts.reachesYouOn}. The app will always show your exact date.`,
      'There is nothing you need to do now.',
    ]);
  }
  const per = (isAnnual: boolean) => (isAnnual ? 'سنويًا' : 'شهريًا');
  const billing = (isAnnual: boolean) => (isAnnual ? 'الفوترة السنوية' : 'الفوترة الشهرية');
  const from = (c: KesChange): ArPart[] => ['من ', { ltr: kes('ar', c.old) }, ' إلى ', { ltr: kes('ar', c.new) }];
  return {
    subject: 'تغيير في سعر اشتراكك في رصيد ستوك',
    ...arBody([
      ['تتغير أسعار خطة «', plan, '» التي تشترك فيها شركتك في رصيد ستوك:'],
      changed(own)
        ? [`سعر خطتك (${billing(annual)}): `, ...from(own), ` ${per(annual)}.`]
        : [`يبقى سعر خطتك (${billing(annual)}) `, { ltr: kes('ar', own.old) }, ` ${per(annual)}.`],
      ...(changed(other) ? [[`سعر الخطة مع ${billing(!annual)}: `, ...from(other), ` ${per(!annual)}.`]] : []),
      ...(changed(facts.seat) ? [['المقعد الإضافي: ', ...from(facts.seat), ' شهريًا.']] : []),
      ...(changed(facts.project) ? [['المشروع الإضافي: ', ...from(facts.project), ' شهريًا.']] : []),
      facts.reachesYouOn === null
        ? [
            'يسري السعر الجديد من أول تجديد لاشتراكك في ',
            { ltr: facts.priceDate },
            ' أو بعده. اشتراكك مُعدّ للانتهاء؛ وإذا جدّدته فسيسري عليك السعر الجديد. يعرض التطبيق دائمًا تاريخك الدقيق.',
          ]
        : [
            'يسري السعر الجديد من أول تجديد لاشتراكك في ',
            { ltr: facts.priceDate },
            ' أو بعده. ومن المتوقع أن يكون ذلك بالنسبة لك في ',
            { ltr: facts.reachesYouOn },
            '. يعرض التطبيق دائمًا تاريخك الدقيق.',
          ],
      ['لا يلزمك فعل أي شيء الآن.'],
    ]),
  };
}

/** What a receipt states (C20): the invoice number (`formatInvoiceNumber`), the amount paid, and the company-zone payment day. */
export interface PaymentReceivedFacts {
  invoiceNumber: string;
  amountKes: number;
  paidAt: string;
}

/** C20 (P-a): a payment applied to an invoice (PAYMENT_RECEIVED). Exempt from the daily cap. */
export function paymentReceivedEmail(locale: string, facts: PaymentReceivedFacts): EmailContent {
  const lang = langOf(locale);
  if (lang === 'en') {
    return enBody(`Payment received for ${facts.invoiceNumber}`, [
      `We received your company's payment of ${kes('en', facts.amountKes)} for invoice ${facts.invoiceNumber}, paid on ${facts.paidAt}. Thank you.`,
      'The invoice and its receipt are on the Billing page in Raseed Stock.',
      'Prices exclude VAT. Raseed Stock is not registered for VAT.',
    ]);
  }
  return {
    subject: `تم استلام الدفعة للفاتورة ${facts.invoiceNumber}`,
    ...arBody([
      ['استلمنا دفعة شركتك بمبلغ ', { ltr: kes('ar', facts.amountKes) }, ' للفاتورة ', { ltr: facts.invoiceNumber }, '، المدفوعة في ', { ltr: facts.paidAt }, '. شكرًا لك.'],
      ['الفاتورة وإيصالها في صفحة الفوترة في رصيد ستوك.'],
      ['الأسعار لا تشمل ضريبة القيمة المضافة. رصيد ستوك غير مسجّل في ضريبة القيمة المضافة.'],
    ]),
  };
}

/** What a terms-change notice states (M17c T3, C4). */
export interface TermsChangeFacts {
  /** The company-zone day of the version's `effectiveAt`, the same for every company (T4). */
  effectiveOn: string;
  material: boolean;
  /** The version's summary in the reader's language (`summaryEn` or `summaryAr`), operator text: escaped in the HTML. */
  summary: string;
  /** `${PUBLIC_WEB_URL}/terms/{version}`, where the version stays readable (T2). */
  link: string;
}

/**
 * M17c (T3, T5, T6, C4): a new Terms of Service version (TERMS_CHANGE, the `terms-notice` job). Exempt from the daily
 * cap. It states the day the version takes effect, the summary in the reader's language and the link to the version.
 * Acceptance is by continued use: nothing is asked. A material change names the way out (T3: "If you don't agree, you
 * can cancel before {date}."), with the refund rules (a monthly plan ends with its paid period, unrefunded; an annual
 * one has its unused whole months refunded, T8).
 */
export function termsChangeEmail(locale: string, facts: TermsChangeFacts): EmailContent {
  const link = { href: facts.link };
  if (langOf(locale) === 'en') {
    return {
      subject: 'Raseed Stock is updating its Terms of Service',
      ...partsBody('en', [
        [`We are updating Raseed Stock's Terms of Service. The updated terms take effect on ${facts.effectiveOn}.`],
        [`What's changing: ${facts.summary}`],
        ['Read the updated terms: ', link],
        ...(facts.material
          ? [
              [
                `If you don't agree, you can cancel before ${facts.effectiveOn}. On a monthly plan your subscription ends at the end of the period you have paid for, with no refund. On an annual plan we refund the whole months you have not used; contact support.`,
              ],
            ]
          : []),
        ['If you keep using Raseed Stock after that day, you accept the updated terms.'],
      ]),
    };
  }
  return {
    subject: 'رصيد ستوك يحدّث شروط الخدمة',
    ...partsBody('ar', [
      ['نحدّث شروط الخدمة الخاصة برصيد ستوك. تسري الشروط المحدّثة اعتبارًا من ', { ltr: facts.effectiveOn }, '.'],
      ['ما الذي يتغير: ', facts.summary],
      ['اقرأ الشروط المحدّثة: ', link],
      ...(facts.material
        ? [
            [
              'إذا لم توافق، يمكنك إلغاء اشتراكك قبل ',
              { ltr: facts.effectiveOn },
              '. في الخطة الشهرية ينتهي اشتراكك بنهاية الفترة التي دفعت مقابلها، دون استرداد. وفي الخطة السنوية نردّ إليك مقابل الأشهر الكاملة التي لم تستخدمها؛ تواصل مع الدعم.',
            ],
          ]
        : []),
      ['استمرارك في استخدام رصيد ستوك بعد ذلك اليوم يعني قبولك للشروط المحدّثة.'],
    ]),
  };
}

// ---------------------------------------------------------------- M27 notices (D-198), sent by the billing sweep

/**
 * What a maintenance email states (M27, D-198, plan rulings 4 and 5): the window's start and end as `YYYY-MM-DD HH:mm`
 * in the company's zone (`zonedStamp`), and that zone's IANA name. Western digits in both languages.
 */
export interface MaintenanceFacts {
  startsAt: string;
  endsAt: string;
  zone: string;
}

/**
 * M27 (D-198): a planned maintenance window was announced (MAINTENANCE). Sent once per company and window, before it
 * starts, to every active user with an email (plan ruling 4). No link: the reader opens Raseed as they always do, where
 * the same window shows as a banner.
 */
export function maintenanceEmail(locale: string, facts: MaintenanceFacts): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody('Planned maintenance on Raseed Stock', [
      `Raseed Stock will be down for planned maintenance from ${facts.startsAt} to ${facts.endsAt} (${facts.zone} time).`,
      'During that time Raseed Stock may not open or save. Changes made on a phone without a connection are kept on it and sent once Raseed Stock is back.',
      'You do not need to do anything. Questions? Open Help & support in the app.',
    ]);
  }
  return {
    subject: 'صيانة مخطط لها في رصيد ستوك',
    ...arBody([
      ['سيتوقف رصيد ستوك للصيانة المخطط لها من ', { ltr: facts.startsAt }, ' إلى ', { ltr: facts.endsAt }, ' (بتوقيت ', { ltr: facts.zone }, ').'],
      ['قد لا يفتح رصيد ستوك أو يحفظ خلال هذه الفترة. التغييرات المسجّلة على الهاتف دون اتصال تبقى محفوظة عليه وتُرسل عند عودة رصيد ستوك.'],
      ['لا يلزمك فعل أي شيء. لديك سؤال؟ افتح «المساعدة والدعم» في التطبيق.'],
    ]),
  };
}

/** What a payment-failed email states (M27, D-198): the invoice (`formatInvoiceNumber`), its amount, and the company-zone day of the attempt. */
export interface PaymentFailedFacts {
  invoiceNumber: string;
  amountKes: number;
  attemptedOn: string;
}

/**
 * M27 (D-198, plan rulings 12 to 15): a payment attempt ended unpaid (PAYMENT_FAILED), learned after the fact: never for
 * a refusal the payer read on screen at once. To every active MANAGEMENT user with an email. No link, as every billing
 * email (a link in a billing email is what a phishing copy carries).
 */
export function paymentFailedEmail(locale: string, facts: PaymentFailedFacts): EmailContent {
  if (langOf(locale) === 'en') {
    return enBody(`Payment not completed for ${facts.invoiceNumber}`, [
      `A payment of ${kes('en', facts.amountKes)} for invoice ${facts.invoiceNumber}, started on ${facts.attemptedOn}, did not go through. No payment was recorded, and the invoice is still open.`,
      'To try again, sign in to Raseed Stock, open Billing and pay the invoice, by M-Pesa or by card. If the money left your account, contact support with the invoice number.',
      'Questions? Open Help & support in the app.',
    ]);
  }
  return {
    subject: `لم تكتمل الدفعة للفاتورة ${facts.invoiceNumber}`,
    ...arBody([
      ['لم تكتمل دفعة بمبلغ ', { ltr: kes('ar', facts.amountKes) }, ' للفاتورة ', { ltr: facts.invoiceNumber }, '، بدأت في ', { ltr: facts.attemptedOn }, '. لم تُسجَّل أي دفعة، وما زالت الفاتورة مفتوحة.'],
      ['لتحاول مرة أخرى، سجّل الدخول إلى رصيد ستوك وافتح صفحة الفوترة وادفع الفاتورة عبر M-Pesa أو بالبطاقة. إذا خُصم المبلغ من حسابك فتواصل مع الدعم واذكر رقم الفاتورة.'],
      ['لديك سؤال؟ افتح «المساعدة والدعم» في التطبيق.'],
    ]),
  };
}
