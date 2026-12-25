import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChevronDown, Download, KeyRound, Languages, LifeBuoy } from 'lucide-react';
import { useAuth } from '../../auth/AuthProvider';
import { prompt, readInstall, subscribeInstall } from '../../pwa/installStore';
import { IosInstallGuide } from '../IosInstallGuide';
import { LanguageToggle } from '../LanguageToggle';
import { SignOutButton } from '../SignOutButton';

/** The first letters of the first and last words of a name ("Amina Noor" is AN); works for any script. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = [...(words[0] ?? '')][0] ?? '';
  const last = words.length > 1 ? ([...(words[words.length - 1] ?? '')][0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/** One row of the panel: an icon, then words, all on the same two lines down the panel. */
const ROW = 'flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-start text-md text-ink';
const PRESSED = 'transition duration-150 hover:bg-slate-100 active:scale-[0.98]';
const ICON = 'h-5 w-5 shrink-0 text-ink-muted';

/**
 * M32, put in order in M33: who is signed in and where; then their language, password and help; then signing out, apart. A disclosure (a
 * button and the panel it opens), not an ARIA menu: Tab walks its controls. Escape closes it and gives the focus back;
 * a press or a focus outside closes it. The log-out warning is a dialog inside the panel, so it keeps the panel open.
 */
export function AccountMenu({ onSupport }: { onSupport: () => void }) {
  const { t } = useTranslation(['common', 'auth', 'settings']);
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const install = useSyncExternalStore(subscribeInstall, readInstall);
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

  /** The pressed row goes with the panel, so the focus is on the menu's own button first: the dialog gives it back there. */
  function openSupport() {
    button.current?.focus();
    setOpen(false);
    onSupport();
  }

  /** The browser's own dialog where it has one; on an iPhone or iPad, how to do it by hand. */
  function openInstall() {
    button.current?.focus();
    setOpen(false);
    if (install.canPrompt) void prompt();
    else setGuide(true);
  }

  if (!session) return null;
  const { name, role } = session.user;
  const { company } = session;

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
        <div id={panelId} data-testid="account-panel" className="account-panel absolute end-0 top-full mt-2 overflow-y-auto w-80 max-w-[calc(100vw-1.5rem)] animate-unfold divide-y divide-slate-200 rounded-card bg-white shadow-raised">
          <div className="flex items-center gap-3 p-4">
            <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-md font-semibold text-brand-800">{initialsOf(name)}</span>
            <div className="min-w-0">
              <p className="truncate text-md font-semibold text-ink"><bdi>{name}</bdi></p>
              <p className="truncate text-sm text-ink-muted">{t(`settings:users.roles.${role}`)}</p>
              <p className="truncate text-sm text-ink-muted"><bdi>{company.name}</bdi></p>
            </div>
          </div>
          <div className="p-2">
            <div className={`${ROW} justify-between !pe-0`}>
              <span className="flex items-center gap-3">
                <Languages aria-hidden className={ICON} />
                {t('common:language.label')}
              </span>
              <LanguageToggle className="bg-slate-100" />
            </div>
            <Link to="/account/password" onClick={() => setOpen(false)} className={`${ROW} ${PRESSED}`}>
              <KeyRound aria-hidden className={ICON} />
              {t('auth:changePassword.menu')}
            </Link>
            <button type="button" aria-haspopup="dialog" onClick={openSupport} className={`${ROW} ${PRESSED}`}>
              <LifeBuoy aria-hidden className={ICON} />
              {t('common:support.open')}
            </button>
            {install.available && (
              <button type="button" onClick={openInstall} className={`${ROW} ${PRESSED}`}>
                <Download aria-hidden className={ICON} />
                {t('common:install.install')}
              </button>
            )}
          </div>
          <div className="p-2">
            <SignOutButton row />
          </div>
        </div>
      )}
      {guide && <IosInstallGuide onClose={() => setGuide(false)} />}
    </div>
  );
}
