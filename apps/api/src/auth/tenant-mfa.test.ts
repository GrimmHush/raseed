import type { ArgumentsHost } from '@nestjs/common';
import { AllExceptionsFilter } from '../common/errors/all-exceptions.filter';
import type { ErrorReporter } from '../common/errors/error-reporter';
import { tenantMfaKeys } from './tenant-mfa';

// The unit run has no full environment: only the two keys tenantMfaKeys reads, both absent.
jest.mock('../config/env', () => ({ getEnv: () => ({ TENANT_MFA_KEY: undefined, TENANT_MFA_KEY_PREVIOUS: undefined }) }));

/**
 * M14 final review Minor 5: an absent TENANT_MFA_KEY (dev and test only; production refuses to boot without it) is a
 * server fault. The client gets the bare 500 INTERNAL; the reason lives only in the server log.
 */
describe('tenantMfaKeys without TENANT_MFA_KEY', () => {
  it('answers a bare 500 INTERNAL and logs the reason server-side only', () => {
    let thrown: unknown;
    try {
      tenantMfaKeys();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);

    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ requestId: 'req-1', method: 'POST', url: '/auth/mfa/verify' }),
      }),
    } as unknown as ArgumentsHost;
    const logger = { error: jest.fn(), warn: jest.fn() };
    const reporter = { report: jest.fn() };
    new AllExceptionsFilter(logger as never, reporter as ErrorReporter).catch(thrown, host);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({ code: 'INTERNAL', requestId: 'req-1' });
    expect(JSON.stringify(logger.error.mock.calls[0]?.[0]?.err?.message)).toContain('TENANT_MFA_KEY is not set');
  });
});
