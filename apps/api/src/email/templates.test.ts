import { accountLockedEmail, mfaResetEmail } from './templates';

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
