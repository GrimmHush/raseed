import { ERROR_CODES } from '@raseed/shared';
import { countOutcomes } from './sync-outcomes';

describe('countOutcomes (M26)', () => {
  it('two APPLIED, one DUPLICATE, one REJECTED NOT_FOUND and one REJECTED SUBSCRIPTION_READ_ONLY count as applied 2, rejected 1', () => {
    expect(
      countOutcomes([
        { status: 'APPLIED' },
        { status: 'APPLIED' },
        { status: 'DUPLICATE' },
        { status: 'REJECTED', code: ERROR_CODES.NOT_FOUND },
        { status: 'REJECTED', code: ERROR_CODES.SUBSCRIPTION_READ_ONLY },
      ]),
    ).toEqual({ applied: 2, rejected: 1 });
  });

  it('an empty list counts as 0 and 0', () => {
    expect(countOutcomes([])).toEqual({ applied: 0, rejected: 0 });
  });
});
