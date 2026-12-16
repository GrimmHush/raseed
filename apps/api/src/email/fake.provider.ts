import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailProvider, EmailSent } from './email-provider';

/**
 * M8 Task 11: `EMAIL_PROVIDER=fake`, for development and tests; refused at boot unless NODE_ENV is
 * explicitly development or test (config/env.ts). Records every message in `sent`, which e2e tests read
 * through DI (`app.get(EmailRegistry).provider()`).
 *
 * The push happens synchronously inside `send`, before its first await, so a caller that does not await
 * the delivery (AuthService sends after answering) has still recorded the message when the request returns.
 */
export class FakeEmailProvider implements EmailProvider {
  readonly sent: EmailMessage[] = [];
  /** M17c (C4): the message id each send answered, by recipient address (the latest per address). */
  readonly ids = new Map<string, string>();

  send(msg: EmailMessage): Promise<EmailSent> {
    this.sent.push({ ...msg });
    const id = `fake_${randomUUID()}`;
    this.ids.set(msg.to, id);
    return Promise.resolve({ id });
  }
}
