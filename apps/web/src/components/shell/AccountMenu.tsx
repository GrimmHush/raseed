import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChevronDown, KeyRound } from 'lucide-react';
import { useAuth } from '../../auth/AuthProvider';
import { LanguageToggle } from '../LanguageToggle';
import { SignOutButton } from '../SignOutButton';

/** The first letters of the first and last words of a name ("Amina Noor" is AN); works for any script. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = [...(words[0] ?? '')][0] ?? '';
  const last = words.length > 1 ? ([...(words[words.length - 1] ?? '')][0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/**
 * M32: who is signed in, and what belongs to them: their language, their password and signing out. A disclosure (a
 * button and the panel it opens), not an ARIA menu: Tab walks its controls. Escape closes it and gives the focus back;
 * a press or a focus outside closes it. The log-out warning is a dialog inside the panel, so it keeps the panel open.
 */
export function AccountMenu() {
  const { t } = useTranslation(['common', 'auth', 'settings']);
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open]);

  if (!session) return null;
  const { name, role } = session.user;

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the wrapper only hears Escape from the controls inside it
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        // A dialog opened from the panel handles its own Escape.
        if (event.key !== 'Escape' || !open || root.current?.querySelector('dialog[open]')) return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        data-testid="account-menu"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((now) => !now)}
        className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-1 text-ink transition duration-150 hover:bg-surface"
      >
        {/* The initials stay in the name ("Account AN"): the visible text of a control is part of its name (WCAG 2.5.3). */}
        <span className="sr-only">{t('common:nav.account')} </span>
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-800">{initialsOf(name)}</span>
        <ChevronDown aria-hidden className={`hidden h-4 w-4 transition-transform duration-150 sm:block ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId} data-testid="account-panel" className="absolute end-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1.5rem)] animate-settle rounded-card bg-white p-2 shadow-raised">
          <div className="border-b border-slate-200 px-3 pb-3 pt-2">
            <p className="truncate text-md font-semibold text-ink"><bdi>{name}</bdi></p>
            <p className="text-sm text-ink-muted">{t(`settings:users.roles.${role}`)}</p>
          </div>
          <div className="flex min-h-12 items-center justify-between gap-3 px-3 pt-1">
            <span className="text-md text-ink">{t('common:language.label')}</span>
            <LanguageToggle />
          </div>
          <Link
            to="/account/password"
            onClick={() => setOpen(false)}
            className="flex min-h-12 items-center gap-3 rounded-control px-3 text-md text-ink hover:bg-surface"
          >
            <KeyRound aria-hidden className="h-5 w-5 shrink-0 text-ink-muted" />
            {t('auth:changePassword.menu')}
          </Link>
          <SignOutButton className="min-h-12 w-full !rounded-control !px-3 text-start" />
        </div>
      )}
    </div>
  );
}
