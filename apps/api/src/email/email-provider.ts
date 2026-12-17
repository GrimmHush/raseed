/** One outgoing message. `text` and `html` carry the same content; mail clients pick one. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /**
   * Re-review N3: the same key on a retry of the same message, so a service that accepted the first attempt but
   * answered 5xx does not send it twice. Resend honours it as `Idempotency-Key` (24 hours); a service without one
   * ignores it.
   */
  idempotencyKey?: string;
}

/**
 * M8 Task 11 (R9): the seam between the app and an email service, shaped like the payment provider seam
 * (D-052). Adding a service is one file implementing this and one case in `email.registry.ts`.
 *
 * `send` resolves once the service accepted the message and rejects otherwise. A rejection's message must
 * never carry the message body: a reset email's body holds a live link.
 */
export interface EmailProvider {
  /**
   * M17c (C4): may answer the service's message id (`{ id }`, null when it gave none), which the terms-change email
   * stores so the provider's delivery webhook can find it. Callers that do not need it ignore the answer.
   */
  send(msg: EmailMessage): Promise<EmailSent | void>;
}

/** What an accepted send answers (M17c C4): the provider's message id, or null. */
export interface EmailSent {
  id: string | null;
}

/**
 * A send the email service refused with an HTTP status (FR-M3). `retryAfterMs` is the answer's `Retry-After` in
 * milliseconds when it gave a number of seconds, else null. Like every send error, its message never carries the body.
 */
export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null,
  ) {
    super(message);
    this.name = 'EmailSendError';
  }
}

/** FR-M3: whether one more attempt may succeed: a 429 (rate limited) or a 5xx. A transport failure or timeout is not. */
export function isRetryableSend(err: unknown): err is EmailSendError {
  return err instanceof EmailSendError && (err.status === 429 || (err.status >= 500 && err.status <= 599));
}
