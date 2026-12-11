import { Injectable, Logger } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { createBreachedPasswordChecker, type BreachedPasswordChecker } from './breached-password.checker';

/**
 * M10 gap 10: the one configured breached-password checker, chosen by `BREACHED_PASSWORD_CHECK` when the app is
 * built (config/env.ts resolves the default: `hibp` in production, `off` elsewhere). One instance per app.
 */
@Injectable()
export class BreachedPasswordRegistry {
  private readonly active: BreachedPasswordChecker;

  constructor() {
    this.active = createBreachedPasswordChecker(getEnv().BREACHED_PASSWORD_CHECK, new Logger('BreachedPassword'));
  }

  checker(): BreachedPasswordChecker {
    return this.active;
  }
}
