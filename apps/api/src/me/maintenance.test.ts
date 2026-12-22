import { maintenanceEmailDue, maintenanceKey, maintenanceNotice, parseMaintenanceKey } from './maintenance';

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

/** M27 (D-198, plan ruling 5): the maintenance email is due only before the window starts, keyed by both instants. */
describe('maintenanceEmailDue, maintenanceKey, parseMaintenanceKey', () => {
  it('is due before the start, and not from the start on', () => {
    expect(maintenanceEmailDue(env, new Date('2027-01-08T00:00:00Z'))).toEqual(WINDOW);
    expect(maintenanceEmailDue(env, new Date('2027-01-10T17:59:59.999Z'))).toEqual(WINDOW);
    expect(maintenanceEmailDue(env, new Date('2027-01-10T18:00:00Z'))).toBeNull();
    expect(maintenanceEmailDue({}, new Date('2027-01-08T00:00:00Z'))).toBeNull();
  });

  it('the key names both instants, fits the column, and reads back; a changed end is another key', () => {
    const key = maintenanceKey(WINDOW);
    expect(key).toBe('2027-01-10T18:00:00.000Z/2027-01-10T20:00:00.000Z');
    expect(key.length).toBeLessThanOrEqual(100);
    expect(parseMaintenanceKey(key)).toEqual({ startsAt: new Date(WINDOW.startsAt), endsAt: new Date(WINDOW.endsAt) });
    expect(maintenanceKey({ ...WINDOW, endsAt: '2027-01-10T21:00:00.000Z' })).not.toBe(key);
  });

  it('reads nothing from another string', () => {
    for (const bad of ['', 'x/y', '2027-01-10T18:00:00Z/2027-01-10T20:00:00Z', `${WINDOW.startsAt}`, '2027-13-40T18:00:00.000Z/2027-01-10T20:00:00.000Z']) {
      expect(parseMaintenanceKey(bad)).toBeNull();
    }
  });
});
