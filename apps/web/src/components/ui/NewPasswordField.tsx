import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CircleAlert, ShieldCheck } from 'lucide-react';
import { Field } from './Field';
import { PasswordInput } from './PasswordInput';

/** passwordField's minimum (packages/shared, auth.ts); NewPasswordField.test pins the two together. */
export const PASSWORD_MIN = 12;

/**
 * Where a person chooses a password: signup, an emailed link, their account. Under the field stands what the server asks
 * for: the length, which fills a ring as the characters come and ends in a tick; and that the password is in no known data
 * leak, which only the server can tell, on saving (D-089). No rule about capitals or symbols, on purpose (D-216): they make
 * passwords harder to type on a phone, not harder to guess.
 *
 * Too short is said once: the length rule itself turns red. Any other problem has its message under the rules. The rules'
 * words never change, so a screen reader hears them once, not at each keystroke; aria-invalid says that one is broken.
 */
export function NewPasswordField({ id, label, error }: { id: string; label: string; error?: string }) {
  const { t } = useTranslation('auth');
  const [length, setLength] = useState(0);
  const met = length >= PASSWORD_MIN;
  const short = Boolean(error) && !met;
  const share = Math.min(length / PASSWORD_MIN, 1);
  return (
    <Field
      id={id}
      label={label}
      required
      unmarked
      error={short ? undefined : error}
      invalid={short}
      hint={
        // Spans: the hint is a paragraph.
        <span className="mt-2 block space-y-1.5">
          <span data-rule="length" data-met={met || undefined} data-broken={short || undefined} className={`flex items-start gap-2 ${short ? 'font-semibold text-danger-700' : ''}`}>
            {short ? (
              <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 animate-pop" />
            ) : met ? (
              <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 animate-pop text-success-600" />
            ) : (
              <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 h-4 w-4 shrink-0 -rotate-90">
                <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" className="stroke-slate-300" />
                <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - share} className={`stroke-brand-600 transition-all duration-150 ${length === 0 ? 'opacity-0' : ''}`} />
              </svg>
            )}
            <span>{t('newPassword.length')}</span>
          </span>{' '}
          <span className="flex items-start gap-2">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('newPassword.leak')}</span>
          </span>{' '}
          <span className="block">{t('newPassword.tip')}</span>
        </span>
      }
    >
      <PasswordInput name={id} autoComplete="new-password" onChange={(event) => setLength(event.target.value.length)} />
    </Field>
  );
}
