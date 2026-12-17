import { formatResult, type CorrectEmailResult } from './tenant-correct-email';

// M18 (T11 review M2): the printout names only the sends that were handed to the provider.
const base: CorrectEmailResult = { userId: 'u-1', companyId: 'c-1', field: 'email', executed: true, mailed: true, mailFailed: false, mailSends: null };

describe('tenant:correct-email formatResult', () => {
  it('no old address (a phone-only manager): only the verification link is claimed, never a notice', () => {
    const printed = formatResult({ ...base, mailSends: { sent: ['verification'], notSent: [] } });
    expect(printed).toContain('The verification link to the new address was given to the email provider');
    expect(printed).not.toContain('notice');
  });

  it('control: both sent: both named', () => {
    const printed = formatResult({ ...base, mailSends: { sent: ['notice', 'verification'], notSent: [] } });
    expect(printed).toContain('The notice to the old address and the verification link to the new address were given to the email provider (delivery is not confirmed).');
  });
});
