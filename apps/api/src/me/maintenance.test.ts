import { maintenanceNotice } from './maintenance';

const env = { MAINTENANCE_STARTS_AT: '2027-01-10T21:00:00+03:00', MAINTENANCE_ENDS_AT: '2027-01-10T23:00:00+03:00' };
const WINDOW = { startsAt: '2027-01-10T18:00:00.000Z', endsAt: '2027-01-10T20:00:00.000Z' };

describe('maintenanceNotice', () => {
  it('unset returns null', () => {
    expect(maintenanceNotice({}, new Date('2027-01-01T00:00:00Z'))).toBeNull();
  });

  it('before the start returns both instants in UTC', () => {
    expect(maintenanceNotice(env, new Date('2027-01-01T00:00:00Z'))).toEqual(WINDOW);
  });

  it('during the window returns them', () => {
    expect(maintenanceNotice(env, new Date('2027-01-10T19:00:00Z'))).toEqual(WINDOW);
  });

  it('at the end instant returns null', () => {
    expect(maintenanceNotice(env, new Date('2027-01-10T20:00:00Z'))).toBeNull();
    expect(maintenanceNotice(env, new Date('2027-01-10T19:59:59.999Z'))).toEqual(WINDOW);
  });
});
