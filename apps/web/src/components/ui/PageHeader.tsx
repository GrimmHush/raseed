import type { ReactNode } from 'react';
import { usePageTitle } from '../usePageTitle';

/**
 * The one h1 of a screen, with an optional subtitle and the screen's primary actions (which wrap below on a phone).
 * It also names the tab: `docTitle`, or the title when it is plain text, or just "Raseed Stock" (usePageTitle).
 */
export function PageHeader({ title, subtitle, actions, aside, docTitle }: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** A HelpTip about the whole screen, beside the title. Outside the h1, so it is not part of the heading's name. */
  aside?: ReactNode;
  /** The tab title when `title` is not plain text (an isolated user-entered name, say). */
  docTitle?: string;
}) {
  usePageTitle(docTitle ?? (typeof title === 'string' ? title : undefined));
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1">
          <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl rtl:tracking-normal">{title}</h1>
          {aside}
        </div>
        {subtitle && <p className="mt-1.5 text-base text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** The link above a screen's title that goes back to its list: close to the title it belongs to, not a section of its own. */
export const BACK_LINK = '-mb-5 flex min-h-11 w-fit items-center text-sm font-semibold text-brand-700 hover:underline';
