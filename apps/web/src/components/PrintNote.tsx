import { useTranslation } from 'react-i18next';
import { useApi } from '../api/queries';
import { useCanWrite } from '../auth/useSubscription';
import { ReadOnlyReason } from './ReadOnlyReason';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { useDownload } from './useDownload';

/**
 * M38 (D-244): downloads the note that goes with the goods, to be signed. A file like the others, so a read-only company
 * is not given it: the button is off with its reason, and a list row (`item`, whose name tells its button from the
 * others') leaves it out rather than repeat the reason on every row.
 */
export function PrintNote({ of, id, item }: { of: 'movements' | 'transfers'; id: string; item?: string }) {
  const { t } = useTranslation('movements');
  const api = useApi();
  const canWrite = useCanWrite();
  const { busy, error, run } = useDownload();
  const print = () => void run(() => api.downloadNote(of, id));
  if (item !== undefined) {
    if (!canWrite) return null;
    return (
      <>
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          aria-label={t('note.printFor', { name: `\u2068${item}\u2069`, interpolation: { escapeValue: false } })}
          className="flex min-h-8 w-fit items-center text-xs font-semibold text-brand-700 underline coarse:min-h-11"
          onClick={print}
        >
          {t('note.print')}
        </button>
        {error && <Alert>{error}</Alert>}
      </>
    );
  }
  return (
    <div className="space-y-2">
      <Button variant="secondary" className="min-h-11" loading={busy} disabled={!canWrite} onClick={print}>{t('note.print')}</Button>
      <ReadOnlyReason kind="download" />
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
