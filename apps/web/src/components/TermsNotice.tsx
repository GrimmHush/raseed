import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { DEFAULT_TIMEZONE, ERROR_CODES, Role, SubscriptionStatus, dayInZone } from '@raseed/shared';
import { acceptTermsMutation } from '../api/legal';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';
import { isolateValues } from './isolateName';
import { useLegalStatus } from './shell/LegalStatus';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';

/**
 * M17 (O2, M17-r): the web side of the terms-change flow, for MANAGEMENT only (the status is company-wide, so the
 * role gate is here; the status is read once by LegalStatusProvider). Dormant: `GET /legal/status` answers `current: null` until versions are published, and then
 * nothing renders. Inside the notice window (published, not accepted, now >= noticeFrom) a banner offers "Review and
 * accept". When `mustAccept` the dialog opens by itself and cannot be dismissed: accept, or cancel through Billing.
 * The blocking dialog steps aside on the Billing page so the way to cancel stays reachable.
 * The /legal/terms link waits for a /legal route (D-134 gate): until then the version text is shown.
 */
export function TermsNotice() {
  const { t } = useTranslation('legal');
  const { session, offline, authedFetch } = useAuth();
  const { pathname } = useLocation();
  const { forError } = useErrorText();
  const { status, reload, setStatus } = useLegalStatus();
  const [open, setOpen] = useState(false);
  const [capacity, setCapacity] = useState('');
  const [authority, setAuthority] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isManager = session?.user.role === Role.MANAGEMENT;
  const { subscription } = useSubscription();
  // T7b: nothing until the subscription is known (null while /me loads), so a CANCELLED company never sees a flash.
  if (!session || !isManager || offline || !status?.current || !subscription) return null;
  const current = status.current;
  const now = Date.now();
  const inWindow = !status.accepted && status.noticeFrom !== null && now >= Date.parse(status.noticeFrom);
  // The server's verdict wins; a cancelled company has left, so is not asked (a scheduled cancel keeps the notice, M17-r).
  if (subscription.status === SubscriptionStatus.CANCELLED) return null;
  if (!status.mustAccept && !inWindow) return null;
  const due = status.mustAccept || (status.effectiveFrom !== null && now >= Date.parse(status.effectiveFrom));

  const zone = session.company.timezone ?? DEFAULT_TIMEZONE;
  // O2: a manager who has scheduled a cancel is not asked to accept a material change (it does not apply to them).
  if (status.material && !status.accepted && status.cancelsAt) {
    return (
      <div
        data-testid="terms-banner"
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-brand-50 px-4 py-2 text-sm text-brand-700"
      >
        <span>{isolateValues(t, 'banner.leaving', { date: <bdi className="tabular-nums">{dayInZone(new Date(status.cancelsAt), zone)}</bdi> })}</span>
        <Link to="/settings/billing" className="inline-flex min-h-11 items-center px-2 font-semibold underline">{t('banner.billing')}</Link>
      </div>
    );
  }

  const blocking = status.mustAccept && !pathname.startsWith('/settings/billing');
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
      if (e instanceof ApiError && e.code === ERROR_CODES.TERMS_NOT_PUBLISHED) void reload();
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
        <span>{t(due ? 'banner.messageDue' : 'banner.message', { terms: current.terms, privacy: current.privacy })}</span>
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
