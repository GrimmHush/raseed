import { Injectable } from '@nestjs/common';

/**
 * "Now" for the subscription state machine and signup's trial end (D-048). Provided once by the
 * global `ClockModule`; the e2e app replaces it with `FakeClock` (test/helpers/clock.ts) so a test
 * can move time forward instead of waiting. `AlertsClock` is separate and unchanged.
 */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
