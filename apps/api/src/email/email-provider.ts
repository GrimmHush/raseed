/** One outgoing message. `text` and `html` carry the same content; mail clients pick one. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * M8 Task 11 (R9): the seam between the app and an email service, shaped like the payment provider seam
 * (D-052). Adding a service is one file implementing this and one case in `email.registry.ts`.
 *
 * `send` resolves once the service accepted the message and rejects otherwise. A rejection's message must
 * never carry the message body: a reset email's body holds a live link.
 */
export interface EmailProvider {
  send(msg: EmailMessage): Promise<void>;
}
