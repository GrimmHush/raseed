import { accountLockedEmail, cancellationEmail, cardFailedEmail, cardRenewalEmail, emailChangedNoticeEmail, graceDayEmail, INVITE_LINK_HOURS, inviteEmail, maintenanceEmail, mfaResetEmail, paymentFailedEmail, paymentReceivedEmail, priceChangeEmail, readOnlyEmail, renewalDueEmail, termsChangeEmail, trialEndingEmail, verifyEmailEmail, welcomeEmail, type PriceChangeFacts, type TermsChangeFacts } from './templates';
import { GRACE_DAYS } from '@raseed/shared';

/** M26 (T7): the welcome email, sent once to the signup owner after they verify their address. */
describe('welcomeEmail', () => {
  const url = 'https://app.example/help/getting-started';
  const count = (s: string, needle: string) => s.split(needle).length - 1;

  it('English is ltr and Arabic is rtl (any locale but en reads Arabic)', () => {
    expect(welcomeEmail('en', url).html).toContain('lang="en" dir="ltr"');
    const ar = welcomeEmail('ar', url);
    expect(ar.html).toContain('lang="ar" dir="rtl"');
    expect(ar.subject).toMatch(/[\u0600-\u06ff]/);
    expect(welcomeEmail('fr', url).subject).toBe(ar.subject);
  });

  it('both hold the help link exactly once in text and in html', () => {
    for (const locale of ['en', 'ar']) {
      const mail = welcomeEmail(locale, url);
      expect(count(mail.text, url)).toBe(1);
      expect(count(mail.html, url)).toBe(1);
    }
  });

  it('the Arabic text holds no Arabic-Indic digits', () => {
    const mail = welcomeEmail('ar', url);
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
  });

  it("it names the guide's five steps in the guide's order, the settings check first, and the subject carries no count", () => {
    const inOrder = (text: string, steps: string[]) => {
      const at = steps.map((s) => text.indexOf(s));
      expect(at[0]).toBeGreaterThanOrEqual(0);
      at.slice(1).forEach((n, i) => expect(n).toBeGreaterThan(at[i]!));
    };
    inOrder(welcomeEmail('en', url).text, [
      '1. Check the company settings: currency and time zone',
      '2. Create your first project',
      '3. Add your team',
      '4. Add the items you stock',
      '5. Record the first receipt',
    ]);
    inOrder(welcomeEmail('ar', url).text, [
      '1. راجع إعدادات الشركة: العملة والمنطقة الزمنية',
      '2. أنشئ أول مشروع',
      '3. أضف فريقك',
      '4. أضف الأصناف التي تخزّنها',
      '5. سجّل أول استلام',
    ]);
    expect(welcomeEmail('en', url).subject).toBe('Welcome to Raseed Stock: your first steps');
    expect(welcomeEmail('ar', url).subject).not.toMatch(/ثلاث/);
  });
});

/** O2 (D-109): the email a user gets when the per-account sign-in lock trips. */
describe('accountLockedEmail', () => {
  const facts = { attempts: 10, minutes: 15, ip: '203.0.113.7' };

  it('in English names the attempts, the pause and the way out, and carries no link', () => {
    const mail = accountLockedEmail('en', facts);
    expect(mail.subject).toBe('Sign-in to your Raseed Stock account is paused');
    expect(mail.text).toContain('10 times');
    expect(mail.text).toContain('15 minutes');
    expect(mail.text).toMatch(/reset your password/i);
    expect(mail.text).toContain('203.0.113.7');
    expect(mail.html).toContain('lang="en" dir="ltr"');
    expect(`${mail.text}${mail.html}`).not.toMatch(/https?:\/\/|<a /);
  });

  it('in Arabic (any locale but en) reads right to left, with the counts in correct Arabic forms', () => {
    const mail = accountLockedEmail('ar', facts);
    expect(mail.subject).toMatch(/[؀-ۿ]/);
    expect(mail.text).toContain('10 مرات');
    expect(mail.text).toContain('15 دقيقة');
    expect(mail.text).toContain('203.0.113.7');
    expect(mail.html).toContain('lang="ar" dir="rtl"');
    expect(mail.html).toContain('<span dir="ltr">203.0.113.7</span>');
    expect(accountLockedEmail('fr', facts).subject).toBe(mail.subject);
    expect(accountLockedEmail('ar', { attempts: 11, minutes: 5 }).text).toMatch(/11 مرة[\s\S]*5 دقائق/);
  });

  it('never puts the IP in the subject, and escapes it in the HTML', () => {
    for (const locale of ['en', 'ar']) {
      const mail = accountLockedEmail(locale, { ...facts, ip: '<b>1.2.3.4</b>' });
      expect(mail.subject).not.toContain('1.2.3.4');
      expect(mail.html).not.toContain('<b>');
      expect(mail.html).toContain('&lt;b&gt;1.2.3.4&lt;/b&gt;');
    }
  });

  it('leaves out the IP line when the IP is unknown', () => {
    expect(accountLockedEmail('en', { attempts: 10, minutes: 15 }).text).not.toMatch(/IP address/);
    expect(accountLockedEmail('ar', { attempts: 10, minutes: 15 }).text).not.toContain('IP');
  });
});

/** M14 (D-110): the email a user gets when a manager or the CLI turned their two-step sign-in off. */
describe('mfaResetEmail', () => {
  it('in English says it was turned off, every device signed out, and how to turn it back on; no link', () => {
    const mail = mfaResetEmail('en');
    expect(mail.subject).toBe('Two-step sign-in was turned off for your Raseed Stock account');
    expect(mail.text).toMatch(/signed out/);
    expect(mail.text).toMatch(/Settings/);
    expect(mail.html).toContain('lang="en" dir="ltr"');
    expect(`${mail.text}${mail.html}`).not.toMatch(/https?:\/\/|<a /);
  });

  it('in Arabic (any locale but en) reads right to left', () => {
    const mail = mfaResetEmail('ar');
    expect(mail.subject).toMatch(/[\u0600-\u06ff]/);
    expect(mail.text).toContain('التحقق بخطوتين');
    expect(mail.html).toContain('lang="ar" dir="rtl"');
    expect(mfaResetEmail('fr').subject).toBe(mail.subject);
  });
});

/** M16 Task 5 (Ruling M16-h): a manager corrected a user's sign-in email. */
describe('a manager changed the sign-in email', () => {
  const link = 'https://app.example/verify-email?token=abc';

  it('the link to the new address says who set it, and nothing about a trial (the reader may be any user)', () => {
    for (const locale of ['en', 'ar']) {
      const mail = verifyEmailEmail(locale, link, { companyName: 'Acme Ltd' });
      expect(mail.text).toContain(link);
      expect(mail.text).toContain('Acme Ltd');
      expect(mail.html).toContain('<bdi>Acme Ltd</bdi>');
      expect(`${mail.subject}${mail.text}`).not.toMatch(/trial|التجربة/i);
    }
    expect(verifyEmailEmail('en', link, { companyName: 'Acme Ltd' }).text).toMatch(/A manager of Acme Ltd set this address/);
    // Without the variant the signup wording is unchanged.
    expect(verifyEmailEmail('en', link).text).toMatch(/Welcome to Raseed Stock/);
  });

  it('the notice to the old address names the company, carries no link, and escapes the name', () => {
    const en = emailChangedNoticeEmail('en', 'Acme Ltd');
    expect(en.text).toContain('Your sign-in email was changed by a manager of Acme Ltd.');
    expect(en.html).toContain('lang="en" dir="ltr"');
    const ar = emailChangedNoticeEmail('ar', 'Acme Ltd');
    expect(ar.subject).toMatch(/[\u0600-\u06ff]/);
    expect(ar.html).toContain('lang="ar" dir="rtl"');
    expect(emailChangedNoticeEmail('fr', 'Acme Ltd').subject).toBe(ar.subject);
    for (const mail of [en, ar]) expect(`${mail.text}${mail.html}`).not.toMatch(/https?:\/\/|<a |@/);
    const hostile = emailChangedNoticeEmail('en', '<b>X</b>');
    expect(hostile.html).not.toContain('<b>');
    expect(hostile.html).toContain('&lt;b&gt;X&lt;/b&gt;');
  });
});

/**
 * M15 (O4, O6, C20, D-125): the billing emails. Every one in en and ar (any locale but en reads Arabic), Western digits
 * only, no link. Grace and read-only subjects carry no amount (a subject shows on a locked screen).
 */
/** A price notice's facts: BASIC monthly at today's prices, nothing changing unless overridden. */
const priceFacts = (over: Partial<PriceChangeFacts> = {}): PriceChangeFacts => ({
  planId: 'BASIC',
  interval: 'MONTHLY',
  monthly: { old: 10_000, new: 10_000 },
  annual: { old: 100_000, new: 100_000 },
  seat: { old: 2_000, new: 2_000 },
  project: { old: 5_000, new: 5_000 },
  priceDate: '2027-03-15',
  reachesYouOn: '2027-04-01',
  ...over,
});

describe('billing emails (D-125)', () => {
  const EASTERN_DIGITS = /[٠-٩۰-۹]/;
  const all = (locale: string) => [
    trialEndingEmail(locale, { endsOn: '2027-03-04' }),
    renewalDueEmail(locale, 7, { endsOn: '2027-03-04' }),
    renewalDueEmail(locale, 1, { endsOn: '2027-03-04' }),
    cardRenewalEmail(locale, { renewsOn: '2027-03-04' }),
    cardFailedEmail(locale, { readOnlyOn: '2027-03-09' }),
    graceDayEmail(locale, { readOnlyOn: '2027-03-09' }),
    readOnlyEmail(locale),
    priceChangeEmail(locale, priceFacts({ monthly: { old: 10_000, new: 12_000 }, annual: { old: 100_000, new: 120_000 } })),
    paymentReceivedEmail(locale, { invoiceNumber: 'INV-000042', amountKes: 12_000, paidAt: '2027-03-04' }),
    cancellationEmail(locale, { endsOn: '2027-03-31' }),
    cancellationEmail(locale, { endsOn: null }),
  ];

  it('each template has an English and an Arabic version, in its direction, with Western digits and no link', () => {
    for (const mail of all('en')) {
      expect(mail.html).toContain('lang="en" dir="ltr"');
      expect(mail.subject).not.toMatch(/[؀-ۿ]/);
      expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/https?:\/\/|<a /);
    }
    for (const mail of all('ar')) {
      expect(mail.html).toContain('lang="ar" dir="rtl"');
      expect(mail.subject).toMatch(/[؀-ۿ]/);
      expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(EASTERN_DIGITS);
      expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/https?:\/\/|<a /);
    }
    // Any locale but en is Arabic, as every other template.
    expect(all('fr').map((m) => m.subject)).toEqual(all('ar').map((m) => m.subject));
    // Ten distinct subjects per language: no two kinds read alike (the terms notice, which carries a link, is tested
    // on its own below; its subject is checked distinct there).
    expect(new Set(all('en').map((m) => m.subject)).size).toBe(10);
    expect(new Set(all('ar').map((m) => m.subject)).size).toBe(10);
  });

  it('M18 (D-168): the cancellation email gives the end date and how to undo before it, or says today and how to subscribe again; data kept; Help & support, no address', () => {
    const scheduled = { en: cancellationEmail('en', { endsOn: '2027-03-31' }), ar: cancellationEmail('ar', { endsOn: '2027-03-31' }) };
    const now = { en: cancellationEmail('en', { endsOn: null }), ar: cancellationEmail('ar', { endsOn: null }) };
    expect(scheduled.en.text).toContain('fully usable until 2027-03-31');
    expect(scheduled.en.text).toContain('Before 2027-03-31, sign in, open Billing and choose Undo cancellation.');
    expect(scheduled.ar.text).toContain('2027-03-31');
    expect(scheduled.ar.text).toContain('«التراجع عن الإلغاء»');
    // The date is isolated left to right inside the Arabic HTML.
    expect(scheduled.ar.html).toContain('<span dir="ltr">2027-03-31</span>');
    expect(now.en.text).toContain('cancelled today');
    expect(now.en.text).not.toMatch(/Undo/);
    expect(now.en.text).toContain('open Billing and choose a plan');
    expect(now.ar.text).toContain('اليوم');
    expect(now.ar.text).not.toContain('التراجع');
    for (const mail of [scheduled.en, now.en]) {
      expect(mail.text).toContain('Your data is kept and never deleted.');
      expect(mail.text).toContain('Help & support');
    }
    for (const mail of [scheduled.ar, now.ar]) {
      expect(mail.text).toContain('بياناتك محفوظة ولا تُحذف أبدًا.');
      expect(mail.text).toContain('«المساعدة والدعم»');
    }
    // No support address or link (the app's dialog carries them), and no digit in either subject.
    for (const mail of [scheduled.en, scheduled.ar, now.en, now.ar]) {
      expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/@|https?:\/\/|<a |wa\.me/);
      expect(mail.subject).not.toMatch(/\d/);
    }
  });

  it('trial ending and renewal due name the date; renewal says 7 days or tomorrow', () => {
    expect(trialEndingEmail('en', { endsOn: '2027-03-04' }).text).toContain('2027-03-04');
    expect(trialEndingEmail('ar', { endsOn: '2027-03-04' }).text).toContain('2027-03-04');
    expect(renewalDueEmail('en', 7, { endsOn: '2027-03-04' }).subject).toMatch(/7 days/);
    expect(renewalDueEmail('en', 1, { endsOn: '2027-03-04' }).subject).toMatch(/tomorrow/);
    expect(renewalDueEmail('ar', 7, { endsOn: '2027-03-04' }).subject).toContain('7 أيام');
    expect(renewalDueEmail('ar', 1, { endsOn: '2027-03-04' }).subject).toContain('غدًا');
    for (const locale of ['en', 'ar']) expect(renewalDueEmail(locale, 1, { endsOn: '2027-03-04' }).text).toContain('2027-03-04');
  });

  it('M31: a card renewal names the day and asks for no payment', () => {
    for (const locale of ['en', 'ar']) {
      const mail = cardRenewalEmail(locale, { renewsOn: '2027-03-04' });
      expect(mail.text).toContain('2027-03-04');
      expect(mail.text).toContain('Paddle');
      expect(mail.text).not.toMatch(/read-only|للقراءة فقط/);
    }
  });

  it('D-208: a failed card names the read-only day and the button on Billing, in the words Billing uses', () => {
    const [en, ar] = ['en', 'ar'].map((l) => cardFailedEmail(l, { readOnlyOn: '2027-03-09' }));
    for (const mail of [en!, ar!]) {
      expect(mail.text).toContain('2027-03-09');
      expect(mail.text).toContain('Paddle');
      expect(mail.subject).not.toMatch(/\d/);
    }
    expect(en!.text).toContain('Update card and pay');
    expect(ar!.text).toContain('«تحديث البطاقة والدفع»');
  });

  it('grace and read-only subjects carry no amount and no digit at all', () => {
    for (const locale of ['en', 'ar']) {
      expect(graceDayEmail(locale, { readOnlyOn: '2027-03-09' }).subject).not.toMatch(/\d/);
      expect(readOnlyEmail(locale).subject).not.toMatch(/\d/);
      expect(graceDayEmail(locale, { readOnlyOn: '2027-03-09' }).text).toContain('2027-03-09');
    }
  });

  it('the price notice names the plan, both prices with KES and thousands separators, and the date it reaches you', () => {
    const facts = priceFacts({ planId: 'PROFESSIONAL', interval: 'ANNUAL', annual: { old: 250_000, new: 300_000 }, reachesYouOn: '2027-05-01' });
    const en = priceChangeEmail('en', facts);
    expect(en.text).toContain('Professional');
    expect(en.text).toContain('Your plan (annual billing): from KES 250,000 to KES 300,000 a year.');
    expect(en.text).toContain('2027-05-01');
    const ar = priceChangeEmail('ar', facts);
    expect(ar.text).toContain('الاحترافية');
    expect(ar.text).toContain('سعر خطتك (الفوترة السنوية): من 250,000 شلن كيني إلى 300,000 شلن كيني سنويًا.');
    expect(ar.text).toContain('2027-05-01');
    expect(ar.html).toContain('<span dir="ltr">2027-05-01</span>');
    expect(ar.html).toContain('<span dir="ltr">300,000 شلن كيني</span>');
    // Only what changes: no seat, project or monthly line.
    for (const mail of [en, ar]) expect(mail.text).not.toMatch(/seat|project|monthly billing|المقعد|المشروع|الشهرية/);
  });

  it('states the price date and the expected renewal, not a promised one (M17c, owner P2, C2)', () => {
    const facts = priceFacts({ monthly: { old: 10_000, new: 12_000 }, priceDate: '2027-03-15', reachesYouOn: '2027-04-01' });
    const en = priceChangeEmail('en', facts);
    expect(en.text).toContain(
      "The new price applies from your first renewal on or after 2027-03-15. For you, that's expected to be 2027-04-01. The app will always show your exact date.",
    );
    expect(en.text).not.toContain('first pays the new prices');
    const ar = priceChangeEmail('ar', facts);
    expect(ar.text).toContain('يسري السعر الجديد من أول تجديد لاشتراكك في 2027-03-15 أو بعده. ومن المتوقع أن يكون ذلك بالنسبة لك في 2027-04-01. يعرض التطبيق دائمًا تاريخك الدقيق.');
    expect(ar.html).toContain('<span dir="ltr">2027-03-15</span>');
    expect(ar.html).toContain('<span dir="ltr">2027-04-01</span>');
  });

  it('M18 (owner ruling on B1): with a cancel scheduled, no expected renewal date, and a line that a renewal pays the new price', () => {
    const facts = priceFacts({ monthly: { old: 10_000, new: 12_000 }, priceDate: '2027-03-15', reachesYouOn: null });
    const en = priceChangeEmail('en', facts);
    expect(en.text).toContain(
      'The new price applies from your first renewal on or after 2027-03-15. Your subscription is set to end; if you renew, the new price applies. The app will always show your exact date.',
    );
    expect(en.text).not.toContain('expected to be');
    const ar = priceChangeEmail('ar', facts);
    expect(ar.text).toContain('يسري السعر الجديد من أول تجديد لاشتراكك في 2027-03-15 أو بعده. اشتراكك مُعدّ للانتهاء؛ وإذا جدّدته فسيسري عليك السعر الجديد. يعرض التطبيق دائمًا تاريخك الدقيق.');
    expect(ar.text).not.toContain('ومن المتوقع');
    expect(ar.html).toContain('<span dir="ltr">2027-03-15</span>');
  });

  it('a seat-only rise lists the seat price and says the plan price stays (fix round 1)', () => {
    const facts = priceFacts({ seat: { old: 2_000, new: 2_500 } });
    const en = priceChangeEmail('en', facts);
    expect(en.text).toContain('Your plan (monthly billing) stays at KES 10,000 a month.');
    expect(en.text).toContain('An extra seat: from KES 2,000 to KES 2,500 a month.');
    expect(en.text).not.toContain('from KES 10,000');
    expect(en.text).not.toMatch(/extra project|annual billing/);
    const ar = priceChangeEmail('ar', facts);
    expect(ar.text).toContain('يبقى سعر خطتك (الفوترة الشهرية) 10,000 شلن كيني شهريًا.');
    expect(ar.text).toContain('المقعد الإضافي: من 2,000 شلن كيني إلى 2,500 شلن كيني شهريًا.');
    expect(ar.text).not.toContain('المشروع الإضافي');
  });

  it('a project-only rise lists the project price', () => {
    const facts = priceFacts({ project: { old: 5_000, new: 6_000 } });
    expect(priceChangeEmail('en', facts).text).toContain('An extra project: from KES 5,000 to KES 6,000 a month.');
    expect(priceChangeEmail('ar', facts).text).toContain('المشروع الإضافي: من 5,000 شلن كيني إلى 6,000 شلن كيني شهريًا.');
  });

  it('a monthly-only rise to an annual subscriber: the own price stays, the monthly line shows the change', () => {
    const facts = priceFacts({ interval: 'ANNUAL', monthly: { old: 10_000, new: 11_000 } });
    const en = priceChangeEmail('en', facts);
    expect(en.text).toContain('Your plan (annual billing) stays at KES 100,000 a year.');
    expect(en.text).toContain('The plan with monthly billing: from KES 10,000 to KES 11,000 a month.');
    const ar = priceChangeEmail('ar', facts);
    expect(ar.text).toContain('يبقى سعر خطتك (الفوترة السنوية) 100,000 شلن كيني سنويًا.');
    expect(ar.text).toContain('سعر الخطة مع الفوترة الشهرية: من 10,000 شلن كيني إلى 11,000 شلن كيني شهريًا.');
  });

  it('renewal due in Arabic counts the grace days in the right plural form', () => {
    expect(renewalDueEmail('ar', 7, { endsOn: '2027-03-04' }).text).toContain(`مهلة ${GRACE_DAYS} أيام`);
    expect(renewalDueEmail('en', 7, { endsOn: '2027-03-04' }).text).toContain(`${GRACE_DAYS} days of grace`);
  });

  it('the receipt names the invoice number, the amount and the payment date; escapes in HTML', () => {
    const facts = { invoiceNumber: 'INV-000042', amountKes: 12_000, paidAt: '2027-03-04' };
    for (const locale of ['en', 'ar']) {
      const mail = paymentReceivedEmail(locale, facts);
      expect(mail.subject).toContain('INV-000042');
      expect(mail.text).toContain('12,000');
      expect(mail.text).toContain('2027-03-04');
    }
    // O3: the VAT position, in text and HTML.
    const en = paymentReceivedEmail('en', facts);
    expect(en.text).toContain('Prices exclude VAT. Raseed Stock is not registered for VAT.');
    expect(en.html).toContain('Prices exclude VAT. Raseed Stock is not registered for VAT.');
    const ar = paymentReceivedEmail('ar', facts);
    expect(ar.text).toContain('الأسعار لا تشمل ضريبة القيمة المضافة. رصيد ستوك غير مسجّل في ضريبة القيمة المضافة.');
    expect(ar.html).toContain('الأسعار لا تشمل ضريبة القيمة المضافة. رصيد ستوك غير مسجّل في ضريبة القيمة المضافة.');
    expect(paymentReceivedEmail('en', { ...facts, invoiceNumber: '<b>x</b>' }).html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('the terms notice gives effectiveAt, the summary in the reader\'s language and the link to the version (M17c T3)', () => {
    const LINK = 'https://app.raseed.example/terms/2027-03-01';
    const facts = (over: Partial<TermsChangeFacts> = {}): TermsChangeFacts => ({ effectiveOn: '2027-04-01', material: true, summary: 'Section 4 now covers refunds.', link: LINK, ...over });
    const en = termsChangeEmail('en', facts());
    expect(en.subject).toBe('Raseed Stock is updating its Terms of Service');
    expect(en.text).toBe(
      [
        "We are updating Raseed Stock's Terms of Service. The updated terms take effect on 2027-04-01.",
        "What's changing: Section 4 now covers refunds.",
        `Read the updated terms: ${LINK}`,
        "If you don't agree, you can cancel before 2027-04-01. On a monthly plan your subscription ends at the end of the period you have paid for, with no refund. On an annual plan we refund the whole months you have not used; contact support.",
        'If you keep using Raseed Stock after that day, you accept the updated terms.',
      ].join('\n\n'),
    );
    expect(en.html).toContain(`<a href="${LINK}">${LINK}</a>`);
    expect(en.html).toContain('lang="en" dir="ltr"');
    // A minor change: no way out offered, only continued use.
    const minor = termsChangeEmail('en', facts({ material: false, summary: 'Wording.' }));
    expect(minor.text).not.toMatch(/cancel|refund/);
    expect(minor.text).toContain('If you keep using Raseed Stock after that day, you accept the updated terms.');

    const ar = termsChangeEmail('ar', facts({ summary: 'يغطي البند 4 الآن المبالغ المستردة.' }));
    expect(ar.subject).toBe('رصيد ستوك يحدّث شروط الخدمة');
    expect(ar.text).toBe(
      [
        'نحدّث شروط الخدمة الخاصة برصيد ستوك. تسري الشروط المحدّثة اعتبارًا من 2027-04-01.',
        'ما الذي يتغير: يغطي البند 4 الآن المبالغ المستردة.',
        `اقرأ الشروط المحدّثة: ${LINK}`,
        'إذا لم توافق، يمكنك إلغاء اشتراكك قبل 2027-04-01. في الخطة الشهرية ينتهي اشتراكك بنهاية الفترة التي دفعت مقابلها، دون استرداد. وفي الخطة السنوية نردّ إليك مقابل الأشهر الكاملة التي لم تستخدمها؛ تواصل مع الدعم.',
        'استمرارك في استخدام رصيد ستوك بعد ذلك اليوم يعني قبولك للشروط المحدّثة.',
      ].join('\n\n'),
    );
    expect(ar.html).toContain('<span dir="ltr">2027-04-01</span>');
    expect(ar.html).toContain(`<a href="${LINK}" dir="ltr">${LINK}</a>`);
    expect(ar.html).toContain('lang="ar" dir="rtl"');
    expect(termsChangeEmail('ar', facts({ material: false, summary: 'صياغة.' })).text).not.toMatch(/إلغاء|استرداد/);
    // Its subject differs from every other billing email's.
    expect(all('en').map((m) => m.subject)).not.toContain(en.subject);
    expect(all('ar').map((m) => m.subject)).not.toContain(ar.subject);
    expect(ar.text).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('the terms notice escapes the operator\'s summary and the link in its HTML', () => {
    const facts: TermsChangeFacts = { effectiveOn: '2027-04-01', material: false, summary: '<script>x</script> & "y"', link: 'https://a.example/terms/2027-03-01?a=1&b=2' };
    for (const locale of ['en', 'ar']) {
      const html = termsChangeEmail(locale, facts).html;
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;');
      expect(html).toContain('href="https://a.example/terms/2027-03-01?a=1&amp;b=2"');
    }
  });

  it('the terms notice has exactly one anchor, in the read-the-terms paragraph, whatever the summary holds (review M7)', () => {
    const LINK = 'https://a.example/terms/2027-03-01';
    // A summary that quotes the link, and a material notice (one paragraph more): the anchor is placed by structure.
    const facts: TermsChangeFacts = { effectiveOn: '2027-04-01', material: true, summary: `See ${LINK}`, link: LINK };
    const en = termsChangeEmail('en', facts).html;
    const ar = termsChangeEmail('ar', facts).html;
    expect(en.match(/<a /g)).toHaveLength(1);
    expect(ar.match(/<a /g)).toHaveLength(1);
    expect(en).toContain(`<p>Read the updated terms: <a href="${LINK}">${LINK}</a></p>`);
    expect(ar).toContain(`<p>اقرأ الشروط المحدّثة: <a href="${LINK}" dir="ltr">${LINK}</a></p>`);
    expect(en).toContain(`<p>What&#39;s changing: See ${LINK}</p>`);
    expect(ar).toContain(`<p>ما الذي يتغير: See ${LINK}</p>`);
  });
});

/** M27 (D-198): the invite, the maintenance email and the payment-failed email. */
describe('M27 emails', () => {
  const arabicDigits = /[\u0660-\u0669\u06f0-\u06f9]/;
  const arabicLetters = /[\u0600-\u06ff]/;
  const all = (m: { subject: string; text: string; html: string }) => `${m.subject}${m.text}${m.html}`;
  const count = (s: string, needle: string) => s.split(needle).length - 1;

  describe('inviteEmail', () => {
    const link = 'https://app.example/reset-password?token=abc_DEF-123&invite=1';
    const facts = { link, companyName: 'Acme <Stores> & Co' };

    it('carries the link in text and html, its 72 hours and the way back when it lapses', () => {
      const en = inviteEmail('en', facts);
      expect(en.text).toContain(link);
      expect(en.html).toContain(link.replace(/&/g, '&amp;'));
      expect(en.text).toContain(`${INVITE_LINK_HOURS} hours`);
      expect(en.text).toContain('Forgot password?');
      expect(INVITE_LINK_HOURS).toBe(72);
      const ar = inviteEmail('ar', facts);
      expect(ar.text).toContain(link);
      expect(ar.text).toContain('72 ساعة');
      expect(ar.text).toContain('نسيت كلمة المرور؟');
    });

    it('names the company, escaped in the html only', () => {
      for (const locale of ['en', 'ar']) {
        const mail = inviteEmail(locale, facts);
        expect(mail.text).toContain('Acme <Stores> & Co');
        expect(mail.html).not.toContain('<Stores>');
        expect(mail.html).toContain('Acme &lt;Stores&gt; &amp; Co');
      }
    });

    it('English is English and Arabic is Arabic, with Western digits; any other locale reads Arabic', () => {
      expect(inviteEmail('en', facts).subject).not.toMatch(arabicLetters);
      expect(inviteEmail('en', facts).html).toContain('lang="en" dir="ltr"');
      const ar = inviteEmail('ar', facts);
      expect(ar.subject).toMatch(arabicLetters);
      expect(ar.html).toContain('lang="ar" dir="rtl"');
      expect(all(ar)).not.toMatch(arabicDigits);
      expect(inviteEmail('fr', facts).subject).toBe(ar.subject);
    });
  });

  describe('maintenanceEmail', () => {
    const facts = { startsAt: '2027-01-09 21:00', endsAt: '2027-01-09 23:00', zone: 'Africa/Nairobi' };

    it('states the start, the end and the zone once each, with no link', () => {
      for (const locale of ['en', 'ar']) {
        const mail = maintenanceEmail(locale, facts);
        expect(count(mail.text, '2027-01-09 21:00')).toBe(1);
        expect(count(mail.text, '2027-01-09 23:00')).toBe(1);
        expect(mail.text).toContain('Africa/Nairobi');
        expect(mail.html).not.toContain('<a ');
        expect(mail.text).not.toMatch(/https?:/);
      }
    });

    it('isolates the times in the Arabic html and keeps Western digits', () => {
      const ar = maintenanceEmail('ar', facts);
      expect(ar.html).toContain('<span dir="ltr">2027-01-09 21:00</span>');
      expect(ar.subject).toMatch(arabicLetters);
      expect(all(ar)).not.toMatch(arabicDigits);
      expect(maintenanceEmail('en', facts).subject).not.toMatch(arabicLetters);
    });
  });

  describe('paymentFailedEmail', () => {
    const facts = { invoiceNumber: 'INV-000042', amountKes: 12500, attemptedOn: '2027-01-09' };

    it('names the invoice in the subject, the amount, the day, and says the invoice is still open; no link', () => {
      const en = paymentFailedEmail('en', facts);
      expect(en.subject).toBe('Payment not completed for INV-000042');
      expect(en.text).toContain('KES 12,500');
      expect(en.text).toContain('2027-01-09');
      expect(en.text).toContain('still open');
      expect(en.html).not.toContain('<a ');
      const ar = paymentFailedEmail('ar', facts);
      expect(ar.subject).toContain('INV-000042');
      expect(ar.text).toContain('12,500 شلن كيني');
      expect(ar.html).toContain('<span dir="ltr">INV-000042</span>');
      expect(all(ar)).not.toMatch(arabicDigits);
    });
  });
});
