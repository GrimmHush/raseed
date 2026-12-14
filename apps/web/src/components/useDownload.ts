import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES, formatInt, type LocaleValue } from '@raseed/shared';
import { ApiError, type DownloadedFile } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { useCanWrite } from '../auth/useSubscription';

/** Hands the blob to the browser under the server's filename. */
export function saveFile({ blob, filename }: DownloadedFile): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked on the next tick: some browsers start the save after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Runs a file download (report PDF/Excel, item card PDF/Excel, invoice PDF) and keeps its busy flag and error text.
 * REPORT_TOO_LARGE names its count; every other code, EXPORT_FAILED (HTTP 503) included, is the
 * errors.json text for its code. A read-only subscription (D-049, D-054) refuses without making a request, unless
 * `allowWhenReadOnly` (P-b, D-131: the invoice PDF, which the server serves a read-only company too).
 */
export function useDownload({ allowWhenReadOnly = false }: { allowWhenReadOnly?: boolean } = {}) {
  const { t, i18n } = useTranslation(['reports', 'billing']);
  const canWrite = useCanWrite();
  const { forError } = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const clear = useCallback(() => {
    latest.current += 1;
    setBusy(false);
    setError(null);
  }, []);

  const run = useCallback(
    async (get: () => Promise<DownloadedFile>) => {
      const mine = ++latest.current;
      if (!canWrite && !allowWhenReadOnly) {
        // D-049: a read-only company may not export. Refused here without a request; the server refuses it too.
        setBusy(false);
        setError(t('billing:readOnly.download'));
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const file = await get();
        if (mine === latest.current) saveFile(file);
      } catch (failure) {
        if (mine !== latest.current) return;
        const count = failure instanceof ApiError ? failure.details?.count : undefined;
        if (failure instanceof ApiError && failure.code === ERROR_CODES.REPORT_TOO_LARGE && typeof count === 'number') {
          setError(t('reports:tooLarge', { count, n: formatInt(count, i18n.language as LocaleValue) }));
        } else {
          setError(forError(failure));
        }
      } finally {
        if (mine === latest.current) setBusy(false);
      }
    },
    [allowWhenReadOnly, canWrite, forError, i18n.language, t],
  );

  return { busy, error, run, clear };
}
