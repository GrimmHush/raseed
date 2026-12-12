import { Injectable, Logger } from '@nestjs/common';
import argon2 from 'argon2';

/** OWASP Password Storage Cheat Sheet, argon2id: 19 MiB, 2 iterations, 1 lane. */
const OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  /** A real hash of a value nobody can supply, used to equalise login timing. */
  private dummyHashPromise?: Promise<string>;

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      // Malformed or truncated hash in the column. Never a 500 on login.
      this.logger.warn('password verify failed on a malformed hash');
      return false;
    }
  }

  /**
   * Burns comparable CPU when the identifier matched no user, so response time
   * does not reveal whether an account exists.
   */
  async dummyVerify(plain: string): Promise<void> {
    this.dummyHashPromise ??= this.hash('raseed-dummy-password-never-valid');
    try {
      await this.verify(await this.dummyHashPromise, plain);
    } catch {
      // Never cache a rejected promise: that would turn every unknown-identifier
      // login into a 500 for the process lifetime, itself an enumeration oracle.
      this.dummyHashPromise = undefined;
      this.logger.warn('dummy hash failed; will retry on the next call');
    }
  }
}
