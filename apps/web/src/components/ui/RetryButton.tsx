import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';

/**
 * Try again after a failed load: busy until the load settles, so a second press cannot start a second one. The error
 * stays on screen meanwhile. A load that rejects is the caller's to show; this only stops being busy.
 *
 * Not `Button loading`: that disables the button, and the browser then drops the keyboard user's focus to the top of
 * the page, far from the button they need again if the load fails once more.
 */
export function RetryButton({ onRetry, className }: { onRetry: () => Promise<unknown>; className?: string }) {
  const { t } = useTranslation('common');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const retry = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await onRetry();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <Button
      variant="secondary"
      className={`aria-busy:opacity-50 ${className ?? ''}`}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={() => void retry()}
    >
      {t('actions.retry')}
    </Button>
  );
}
