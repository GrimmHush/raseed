import { Clock } from '../../src/common/clock';

/**
 * The e2e app's `Clock` (D-048). It follows the wall clock until a test calls `set` or `advance`,
 * then stands still at that instant, so boundaries can be hit to the millisecond. `resetDb`
 * calls `reset`, so a jump in one test never leaks into the next.
 */
export class FakeClock extends Clock {
  private fixed: number | null = null;

  override now(): Date {
    return new Date(this.fixed ?? Date.now());
  }

  set(date: Date): void {
    this.fixed = date.getTime();
  }

  advance(ms: number): void {
    this.fixed = (this.fixed ?? Date.now()) + ms;
  }

  /** Back to following the wall clock. */
  reset(): void {
    this.fixed = null;
  }
}
