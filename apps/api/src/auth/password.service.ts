import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import argon2 from 'argon2';
import { argon2Params } from '../config/env';

/** argon2id, one lane. Memory and passes come from ARGON2_MEMORY_KIB and ARGON2_TIME_COST (M14-a, D-113). */
const PARALLELISM = 1;

/** The PHC string argon2 writes: `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. */
const PHC = /^\$(argon2(?:id|i|d))\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$/;

@Injectable()
export class PasswordService implements OnModuleInit {
  private readonly logger = new Logger(PasswordService.name);

  /** A real hash of a value nobody can supply, used to equalise login timing. */
  private dummyHashPromise?: Promise<string>;

  /**
   * Read on every call rather than once, so the operator CLIs (which build this service with `new`) and the unit
   * tests see the environment as it is. Boot has already refused a bad value (`envSchema`); a CLI run with one throws.
   */
  private options(): argon2.HashOptions & { memoryCost: number; timeCost: number } {
    const params = argon2Params();
    return { type: argon2.argon2id, memoryCost: params.ARGON2_MEMORY_KIB, timeCost: params.ARGON2_TIME_COST, parallelism: PARALLELISM };
  }

  /**
   * M14-a: one boot line with the cost and the measured time of one hash, so production's real cost is observable
   * (the checklist's 250 to 500 ms target is amended to "OWASP minimum, production time logged", D-113). That one hash
   * is the dummy hash login needs anyway, so boot pays nothing extra. Never fails boot.
   */
  async onModuleInit(): Promise<void> {
    const { memoryCost, timeCost, parallelism } = this.options();
    const start = process.hrtime.bigint();
    try {
      await this.warmDummyHash();
    } catch {
      this.logger.warn('argon2id boot timing hash failed; the dummy hash will be retried at the first unknown sign-in');
      return;
    }
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    this.logger.log(`argon2id m=${memoryCost} KiB t=${timeCost} p=${parallelism}: one hash took ${ms} ms`);
  }

  async hash(plain: string): Promise<string> {
    return await argon2.hash(plain, this.options());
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
   * M14-a: true when a stored hash is weaker than the current parameters (fewer KiB or passes, an older argon2
   * version, or not argon2id), so the sign-in that just verified it should store a fresh one. Upgrade only: a hash
   * STRONGER than the current setting is kept, so lowering the env never weakens stored hashes (argon2's own
   * `needsRehash` flags any difference). False for a hash it cannot read; never throws.
   */
  needsRehash(hash: string): boolean {
    const match = PHC.exec(hash);
    if (!match) return false;
    const [, type, version, m, t] = match;
    const { memoryCost, timeCost } = this.options();
    return type !== 'argon2id' || Number(version) < 0x13 || Number(m) < memoryCost || Number(t) < timeCost;
  }

  /**
   * Burns comparable CPU when the identifier matched no user, so response time
   * does not reveal whether an account exists.
   */
  async dummyVerify(plain: string): Promise<void> {
    try {
      await this.verify(await this.warmDummyHash(), plain);
    } catch {
      // Never cache a rejected promise: that would turn every unknown-identifier
      // login into a 500 for the process lifetime, itself an enumeration oracle.
      this.logger.warn('dummy hash failed; will retry on the next call');
    }
  }

  /** The cached dummy hash, computed on first use. A rejection is dropped from the cache and rethrown. */
  private warmDummyHash(): Promise<string> {
    this.dummyHashPromise ??= this.hash('raseed-dummy-password-never-valid').catch((error: unknown) => {
      this.dummyHashPromise = undefined;
      throw error;
    });
    return this.dummyHashPromise;
  }
}
