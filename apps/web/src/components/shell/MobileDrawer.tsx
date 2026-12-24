import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthProvider';
import { AppNavLinks } from '../AppNav';
import { BrandMark } from './BrandMark';
import { TermsLink } from './TermsLink';

/**
 * The phone navigation: a modal <dialog> sliding in from the inline-start side. The parent owns `open`;
 * Escape (cancel), a click on the backdrop and a click on a link all ask it to close. The links are mounted
 * only while open, so the drawer's copy of the nav (and its pending-count read) exists only while it is
 * open; the Sidebar's copy is always mounted, hidden below lg by CSS.
 */
export function MobileDrawer({ open, onClose, onSupport }: { open: boolean; onClose: () => void; onSupport: () => void }) {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    // A backdrop click closes it; the keyboard closes it with Escape (the native cancel, onCancel below).
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      aria-label={t('nav.label')}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A close the parent did not ask for still reaches its state; one it asked for does not echo back.
      onClose={() => { if (openRef.current) onClose(); }}
      // The <dialog> fills the viewport box it is laid out in, so a click whose target is the dialog itself
      // landed on its backdrop, not on the panel inside.
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="drawer m-0 ms-0 me-auto h-dvh max-h-none w-72 max-w-[85vw] overflow-y-auto bg-brand-950 p-0 text-white shadow-raised backdrop:bg-slate-900/50 lg:hidden"
    >
      {open && (
        <div className="flex min-h-full flex-col gap-6 p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
          <div className="flex items-start gap-3 ps-3">
            <div className="min-w-0">
              <BrandMark on="dark" className="h-12" />
              <span className="sr-only">{t('app.name')}</span>
              <p className="mt-2 truncate text-sm text-brand-100/80"><bdi>{session?.company.name}</bdi></p>
            </div>
            {/* First in tab order after the brand, so showModal focuses it; at the inline-end of the header. */}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('nav.close')}
              className="ms-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <AppNavLinks onNavigate={onClose} />
          <TermsLink onNavigate={onClose} onSupport={onSupport} />
        </div>
      )}
    </dialog>
  );
}
