import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

/** passwordField's minimum (packages/shared, auth.ts); PasswordRule.test pins the two together. */
export const PASSWORD_MIN = 12;

/**
 * The length rule of a new password, as the field's hint: a ring that fills as the characters come and turns into a
 * tick when there are enough. The words never change, so a screen reader hears the rule once, not each keystroke.
 */
export function PasswordRule({ length, children }: { length: number; children: ReactNode }) {
  const met = length >= PASSWORD_MIN;
  const share = Math.min(length / PASSWORD_MIN, 1);
  return (
    <span className="flex items-start gap-1.5" data-met={met || undefined}>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 h-4 w-4 shrink-0 -rotate-90">
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" className="stroke-slate-300" />
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - share} className={`transition-all duration-150 ${met ? 'stroke-success-600' : 'stroke-brand-600'} ${length === 0 ? 'opacity-0' : ''}`} />
      </svg>
      <span>{children}</span>
      {met && <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 animate-pop text-success-600" />}
    </span>
  );
}
