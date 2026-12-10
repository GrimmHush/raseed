import { Injectable } from '@nestjs/common';
import { getEnv } from '../config/env';
import type { EmailProvider } from './email-provider';
import { FakeEmailProvider } from './fake.provider';
import { ResendEmailProvider } from './resend.provider';

/**
 * M8 Task 11 (R9): the one configured email provider, chosen by `EMAIL_PROVIDER` when the app is built
 * (`fake` | `resend` | unset). config/env.ts has already required Resend's key and sender and refused
 * `fake` outside development and test. One instance per app, so the fake's `sent` is shared.
 */
@Injectable()
export class EmailRegistry {
  private readonly active: EmailProvider | null;

  constructor() {
    const env = getEnv();
    switch (env.EMAIL_PROVIDER) {
      case 'fake':
        this.active = new FakeEmailProvider();
        break;
      case 'resend':
        this.active = new ResendEmailProvider(env.RESEND_API_KEY as string, env.EMAIL_FROM as string);
        break;
      default:
        this.active = null;
    }
  }

  /** The configured provider, or null (nothing is sent; forgot-password still answers 202). */
  provider(): EmailProvider | null {
    return this.active;
  }
}
