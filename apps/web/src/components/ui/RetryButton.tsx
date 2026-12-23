import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';

/**
 * Try again after a failed load: busy until the load settles, so a second press cannot start a second one. The error
 * stays on screen meanwhile. A load that rejects is the caller's to show; this only stops being busy.
 */
export function RetryButton({ onRetry, className }: { onRetry: () => Promise<unknown>; className?: string }) {
  const { t } = useTranslation('common');
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  };
  return <Button variant="ghost" className={className} loading={busy} onClick={() => void retry()}>{t('actions.retry')}</Button>;
}
