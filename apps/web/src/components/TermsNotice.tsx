import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { DEFAULT_TIMEZONE, ERROR_CODES, Role, dayInZone, type LegalStatus } from '@raseed/shared';
import { acceptTermsMutation, legalStatusQuery } from '../api/legal';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';

/**
 * M17 (O2, M17-r): the web side of the terms-change flow, for MANAGEMENT only (the status is company-wide, so the
 * role gate is here). Dormant: `GET /legal/status` answers `current: null` until versions are published, and then
 * nothing renders. Inside the notice window (published, not accepted, now >= noticeFrom) a banner offers "Review and
 * accept". When `mustAccept` the dialog opens by itself and cannot be dismissed: accept, or cancel through Billing.
 * The blocking dialog steps aside on the Billing page (and platform screens) so the way to cancel stays reachable.
 * The /legal/terms link waits for a /legal route (D-134 gate): until then the version text is shown.
 */
export function TermsNotice() {
  const { t } = useTranslation('legal');
  const { session, offline, authedFetch } = useAuth();
  const { pathname } = useLocation();
  const { forError } = useErrorText();
  const [status, setStatus] = useState<LegalStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [capacity, setCapacity] = useState('');
  const [authority, setAuthority] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isManager = session?.user.role === Role.MANAGEMENT;
  const userId = session?.user.id ?? null;

  const load = useCallback(async () => {
    try {
      setStatus(await legalStatusQuery(authedFetch));
    } catch {
      // A failed read is "nothing to show": the banner is a courtesy, the server still decides.
      setStatus(null);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!userId || !isManager || offline) { setStatus(null); return; }
    void load();
    // authedFetch changes with the session; one read per signed-in manager.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isManager, offline]);

  if (!session || !isManager || offline || !status?.current) return null;
  const current = status.current;
  const inWindow = !status.accepted && status.noticeFrom !== null && Date.now() >= Date.parse(status.noticeFrom);
  if (!inWindow) return null;

  const blocking = status.mustAccept && !pathname.startsWith('/settings/billing') && !pathname.startsWith('/platform');
  const zone = session.company.timezone ?? DEFAULT_TIMEZONE;
  const effective = status.effectiveFrom ? dayInZone(new Date(status.effectiveFrom), zone) : null;
  const canSubmit = capacity.trim().length >= 2 && authority && !busy;

  async function accept(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await acceptTermsMutation(authedFetch, { termsVersion: current.terms, privacyVersion: current.privacy, capacity: capacity.trim(), authority: true });
      setStatus(fresh);
      setOpen(false);
      setCapacity('');
      setAuthority(false);
    } catch (e) {
      setError(forError(e));
      if (e instanceof ApiError && e.code === ERROR_CODES.TERMS_NOT_PUBLISHED) void load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        data-testid="terms-banner"
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-brand-50 px-4 py-2 text-sm text-brand-700"
      >
        <span>{t(status.mustAccept ? 'banner.messageDue' : 'banner.message', { terms: current.terms, privacy: current.privacy })}</span>
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 px-2 font-semibold underline">
          {t('banner.review')}
        </button>
      </div>
      <Dialog
        open={open || blocking}
        onClose={() => { if (!blocking) setOpen(false); }}
        title={t('dialog.title')}
      >
        <form onSubmit={(e) => void accept(e)} className="space-y-4" data-testid="terms-dialog" data-blocking={blocking ? 'true' : 'false'}>
          <p className="text-sm text-ink-muted">{t('dialog.versions', { terms: current.terms, privacy: current.privacy })}</p>
          {effective && <p className="text-sm text-ink-muted">{t('dialog.effective', { date: effective })}</p>}
          <div className="space-y-1.5">
            <label htmlFor="terms-capacity" className="block text-sm font-semibold text-ink-muted">{t('dialog.capacity')}</label>
            <Input id="terms-capacity" value={capacity} maxLength={80} onChange={(e) => setCapacity(e.target.value)} autoComplete="organization-title" />
          </div>
          <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
            <input type="checkbox" checked={authority} onChange={(e) => setAuthority(e.target.checked)} className="mt-0.5 size-5 shrink-0" />
            <span>{t('dialog.authority', { company: session.company.name })}</span>
          </label>
          {error && <p role="alert" className="text-xs font-medium text-danger-700">{error}</p>}
          {blocking && (
            <p className="text-sm text-ink-muted">
              {t('dialog.decline')}{' '}
              <Link to="/settings/billing" className="font-semibold text-brand-700 underline">{t('dialog.goToBilling')}</Link>
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {!blocking && <Button variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>{t('dialog.later')}</Button>}
            <Button type="submit" className="min-h-11" disabled={!canSubmit} loading={busy}>{t('dialog.accept')}</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
