import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_TIMEZONE, dayInZone, exportAllowed, type PlatformCompanyRow } from '@raseed/shared';
import type { DownloadedFile } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { saveFile } from '../components/useDownload';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { platformPost } from './platformClient';

/** The company's one data export: on its page only once it has asked for it. */
export function CompanyExport({ company, onDone }: { company: PlatformCompanyRow; onDone: () => void }) {
  const { t } = useTranslation(['platform', 'common']);
  const { forError } = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The API exports only a READ_ONLY or CANCELLED company (D-051, M17-f); a resubscribed one keeps no stale offer (M1).
  // The same shared rule the API applies (`exportAllowed`, M18 T3, audit-carry B3).
  const lapsed = company.status !== null && exportAllowed(company.status);
  const canExport = lapsed && company.exportRequestedAt !== null && !company.exportUsed;
  const canReset = company.exportUsed && lapsed;

  async function fulfil() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const file = await platformPost<DownloadedFile>(`/platform/companies/${company.id}/export`);
      saveFile(file);
      onDone();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      await platformPost(`/platform/companies/${company.id}/export/reset`);
      setMessage(t('platform:detail.exportBox.resetDone'));
      onDone();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setBusy(false);
    }
  }

  // Nothing asked for and nothing given: nothing to say.
  if (!company.exportRequestedAt && !company.exportUsed) return null;
  return (
    <Card
      title={t('platform:detail.exportBox.title')}
      actions={
        <>
          {canExport && <Button loading={busy} onClick={() => void fulfil()}>{t('platform:detail.exportBox.fulfil')}</Button>}
          {canReset && <Button variant="secondary" disabled={busy} onClick={() => setConfirming(true)}>{t('platform:detail.exportBox.reset')}</Button>}
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-sm text-ink-muted">
          {company.exportRequestedAt && t('platform:detail.exportBox.requestedAt', { day: dayInZone(company.exportRequestedAt, DEFAULT_TIMEZONE) })}
          {company.exportRequestedAt && company.exportUsed && ' '}
          {company.exportUsed && t('platform:detail.exportBox.used')}
        </p>
        {error && <Alert>{error}</Alert>}
        {message && <p role="status" className="text-sm font-medium text-success-700">{message}</p>}
      </div>
      {confirming && (
        <ConfirmDialog
          id="export-reset"
          title={t('platform:detail.exportBox.resetTitle')}
          body={t('platform:detail.exportBox.resetBody')}
          confirm={t('platform:detail.exportBox.resetConfirm')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void reset()}
        />
      )}
    </Card>
  );
}
