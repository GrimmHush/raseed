import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Invoice } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { Button } from '../../components/ui/Button';
import { useDownload } from '../../components/useDownload';

/**
 * A PDF button for each of Raseed's own invoices, one download at a time (C20, D-131; P-b: open to a read-only company,
 * so not gated on writing). `error` is the last failure.
 */
export function useInvoicePdf(): { error: string | null; pdfButton: (invoice: Invoice) => ReactNode } {
  const { t } = useTranslation('billing');
  const api = useApi();
  const { busy, error, run } = useDownload({ allowWhenReadOnly: true });
  // T16 minor: the invoice whose PDF is being fetched, so only its own button shows busy.
  const [fetching, setFetching] = useState<string | null>(null);
  const pdfButton = (invoice: Invoice) => (
    <Button
      variant="ghost"
      aria-label={t('billing:invoices.pdfLabel', { number: invoice.displayNumber })}
      loading={busy && fetching === invoice.id}
      disabled={busy}
      onClick={() => {
        setFetching(invoice.id);
        void run(() => api.downloadInvoicePdf(invoice.id));
      }}
    >
      {t('billing:invoices.pdf')}
    </Button>
  );
  return { error, pdfButton };
}
