import { Injectable } from '@nestjs/common';

/**
 * "Now" for the alerts engine. Every alert window is a count of company days from this instant
 * (D-024, D-027), so tests replace it (`jest.spyOn(clock, 'now')`) to place the company's today
 * exactly, instead of depending on the machine's wall clock.
 */
@Injectable()
export class AlertsClock {
  now(): Date {
    return new Date();
  }
}
