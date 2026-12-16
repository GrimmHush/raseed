import { accountLockedEmail, emailChangedNoticeEmail, graceDayEmail, mfaResetEmail, paymentReceivedEmail, priceChangeEmail, readOnlyEmail, renewalDueEmail, termsChangeEmail, trialEndingEmail, verifyEmailEmail, type PriceChangeFacts } from './templates';
import { GRACE_DAYS } from '@raseed/shared';

/** O2 (D-109): the email a user gets when the per-account sign-in lock trips. */
describe('accountLockedEmail', () => {
  const facts = { attempts: 10, minutes: 15, ip: '203.0.113.7' };

  it('in English names the attempts, the pause and the way out, and carries no link', () => {
    const mail = accountLockedEmail('en', facts);
    expect(mail.subject).toBe('Sign-in to your Raseed account is paused');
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
    expect(mail.subject).toBe('Two-step sign-in was turned off for your Raseed account');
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
    expect(verifyEmailEmail('en', link).text).toMatch(/Welcome to Raseed/);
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
  reachesYouOn: '2027-04-01',
  ...over,
});

describe('billing emails (D-125)', () => {
  const EASTERN_DIGITS = /[٠-٩۰-۹]/;
  const all = (locale: string) => [
    trialEndingEmail(locale, { endsOn: '2027-03-04' }),
    renewalDueEmail(locale, 7, { endsOn: '2027-03-04' }),
    renewalDueEmail(locale, 1, { endsOn: '2027-03-04' }),
    graceDayEmail(locale, { readOnlyOn: '2027-03-09' }),
    readOnlyEmail(locale),
    priceChangeEmail(locale, priceFacts({ monthly: { old: 10_000, new: 12_000 }, annual: { old: 100_000, new: 120_000 } })),
    paymentReceivedEmail(locale, { invoiceNumber: 'INV-000042', amountKes: 12_000, paidAt: '2027-03-04' }),
    termsChangeEmail(locale, { effectiveOn: '2027-04-01', material: true }),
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
    // Eight distinct subjects per language: no two kinds read alike.
    expect(new Set(all('en').map((m) => m.subject)).size).toBe(8);
    expect(new Set(all('ar').map((m) => m.subject)).size).toBe(8);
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
    expect(ar.text).toContain('الأسعار لا تشمل ضريبة القيمة المضافة. رصيد غير مسجّل في ضريبة القيمة المضافة.');
    expect(ar.html).toContain('الأسعار لا تشمل ضريبة القيمة المضافة. رصيد غير مسجّل في ضريبة القيمة المضافة.');
    expect(paymentReceivedEmail('en', { ...facts, invoiceNumber: '<b>x</b>' }).html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('the terms notice names the day it takes effect; a material change asks a manager to accept, a minor one does not (O2)', () => {
    const material = { effectiveOn: '2027-04-01', material: true };
    const minor = { effectiveOn: '2027-04-01', material: false };
    const en = termsChangeEmail('en', material);
    expect(en.subject).toBe('Raseed is updating its Terms of Service');
    expect(en.text).toContain('take effect for your company on 2027-04-01');
    expect(en.text).toContain('a manager of your company needs to accept them in Raseed');
    expect(en.text).toContain('If you do not accept, you can cancel. On a monthly plan your subscription ends at the end of the month you have paid for, with no refund. On an annual plan we refund the whole months you have not started; contact support.');
    expect(en.html).toContain('On an annual plan we refund the whole months you have not started; contact support.');
    const enMinor = termsChangeEmail('en', minor);
    expect(enMinor.subject).toBe(en.subject);
    expect(enMinor.text).toContain('2027-04-01');
    expect(enMinor.text).toContain('There is nothing you need to do');
    expect(enMinor.text).not.toMatch(/needs to accept|refund/);

    const ar = termsChangeEmail('ar', material);
    expect(ar.text).toContain('2027-04-01');
    expect(ar.html).toContain('<span dir="ltr">2027-04-01</span>');
    expect(ar.text).toContain('يلزم أن يقبلها أحد مديري شركتك في رصيد');
    expect(ar.text).toContain('إذا لم تقبلها، يمكنك إلغاء الاشتراك. في الخطة الشهرية ينتهي اشتراكك بنهاية الشهر الذي دفعت مقابله، دون استرداد. وفي الخطة السنوية نردّ إليك مقابل الأشهر الكاملة التي لم تبدأ؛ تواصل مع الدعم.');
    // A scheduled cancel: banner only, no click-through asked (M17-r).
    const enScheduled = termsChangeEmail('en', { ...material, cancelScheduled: true });
    expect(enScheduled.text).toContain('2027-04-01');
    expect(enScheduled.text).toContain('there is nothing you need to do');
    expect(enScheduled.text).not.toMatch(/needs to accept|refund/);
    const arScheduled = termsChangeEmail('ar', { ...material, cancelScheduled: true });
    expect(arScheduled.text).toContain('لا يلزمك فعل أي شيء');
    expect(arScheduled.text).not.toContain('يلزم أن يقبلها');
    const arMinor = termsChangeEmail('ar', minor);
    expect(arMinor.text).toContain('لا يلزمك فعل أي شيء');
    expect(arMinor.text).not.toContain('يقبلها');
  });

  it('a material notice whose date is a billing-period start says so, in en and ar; never for a minor change or a scheduled cancel (M17b I1)', () => {
    const facts = { effectiveOn: '2027-05-01', material: true, firstPeriodOnOrAfter: '2027-04-01' };
    const EN = "That is the start of your company's first billing period that begins on or after 2027-04-01 and was not paid for before this notice.";
    const AR = 'ذلك التاريخ هو بداية أول فترة فوترة لشركتك تبدأ في 2027-04-01 أو بعده ولم يُدفع مقابلها قبل هذا الإشعار.';
    expect(termsChangeEmail('en', facts).text).toContain(EN);
    const ar = termsChangeEmail('ar', facts);
    expect(ar.text).toContain(AR);
    expect(ar.html).toContain('<span dir="ltr">2027-04-01</span>');
    // One sentence: the earlier second clause ("Any period you paid for…") is merged into it.
    expect(termsChangeEmail('en', facts).text).not.toContain('Any period you paid for');
    expect(ar.text).not.toContain('على الشروط الحالية');
    for (const over of [{ material: false }, { cancelScheduled: true }, { firstPeriodOnOrAfter: undefined }]) {
      expect(termsChangeEmail('en', { ...facts, ...over }).text).not.toContain('first billing period');
      expect(termsChangeEmail('ar', { ...facts, ...over }).text).not.toContain('أول فترة فوترة');
    }
  });
});
