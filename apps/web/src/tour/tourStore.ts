import { markNewsSeen } from '../news/latestNews';

/** The walkthrough (D-225): who has had it, and a request to see it again. */
export const TOUR_SEEN_PREFIX = 'raseed.tourSeen.';

/** A seam for the tests: most of them open screens as a user nobody has shown around. */
export const tour = { startsByItself: true };

let asked = false;
/** Goes up with every request and every ending: an ending changes what is stored, not only `asked`. */
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version += 1;
  listeners.forEach((listener) => listener());
};

export function subscribeTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const tourVersion = (): number => version;
export const tourAsked = (): boolean => asked;

let ready = false;
/** The shell says when its first load has settled, so the walkthrough does not open over a half-built screen. */
export function setScreenReady(value: boolean): void {
  if (ready === value) return;
  ready = value;
  emit();
}
export const isScreenReady = (): boolean => ready;

/** From Help & support. It starts once the user's home screen is open. */
export function askForTour(): void {
  asked = true;
  emit();
}

export function isTourSeen(userId: string): boolean {
  try {
    return localStorage.getItem(TOUR_SEEN_PREFIX + userId) !== null;
  } catch {
    // No storage: it could not be remembered, so it is not offered on every load.
    return true;
  }
}

/** Finished or skipped: it is not shown by itself again. Kept at sign-out, like the other dismissals. */
export function endTour(userId: string): void {
  asked = false;
  // The first time round everything is new, so nothing is announced after it.
  if (!isTourSeen(userId)) markNewsSeen(userId);
  try {
    localStorage.setItem(TOUR_SEEN_PREFIX + userId, '1');
  } catch {
    // As above.
  }
  emit();
}
