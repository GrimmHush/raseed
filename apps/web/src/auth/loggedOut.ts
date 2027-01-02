import { newId } from './deviceId';

/**
 * The last Log out on this device, for the other open tabs (D-246): without a signal the server cannot end the session in
 * them, and a count sheet left open there would still send what the person agreed to delete. It names the user, so that a
 * tab in which someone else is signed in stays as it is, and changes with each one: no clock is compared.
 */
const KEY = 'raseed.loggedOut';

export function lastLogOut(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function tellLogOut(userId: string): void {
  try {
    localStorage.setItem(KEY, `${userId}.${newId()}`);
  } catch {
    // Blocked storage: the other tabs learn of it from the server, as before.
  }
}
