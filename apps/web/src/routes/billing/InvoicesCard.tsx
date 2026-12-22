import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InvoiceStatus, type Invoice } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';
import { TableWrap } from '../../components/ui/TableWrap';
import { useDownload } from '../../components/useDownload';

/** Raseed's own invoices. Without `onPay` they can be read but not paid (the card page). */
export function InvoicesCard({ title, invoices, kes, day, hasMore, loadingMore, onLoadMore, onPay }: {
  title: string;
  invoices: readonly Invoice[];
  kes: (amount: number) => string;
  day: (iso: string) => string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onPay?: (invoice: Invoice) => void;
}) {
  const { t } = useTranslation('billing');
  const api = useApi();
  const invoicePdf = useDownload({ allowWhenReadOnly: true });
  // T16 minor: the invoice whose PDF is being fetched, so only its own button shows busy.
  const [pdfInvoiceId, setPdfInvoiceId] = useState<string | null>(null);
  return (
    <Card title={title} className="space-y-3">
      {invoices.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('billing:invoices.none')}</p>
      ) : (
        <TableWrap label={title}>
          <table className={TABLE}>
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>{t('billing:invoices.number')}</th>
                <th scope="col" className={TH}>{t('billing:invoices.description')}</th>
                <th scope="col" className={TH}>{t('billing:invoices.date')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:invoices.amount')}</th>
                <th scope="col" className={TH}>{t('billing:invoices.status')}</th>
                <th scope="col" className={TH} />
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <th scope="row" className={`${TD} text-start font-semibold`}><bdi>{inv.displayNumber}</bdi></th>
                  <td className={TD}><bdi>{inv.description}</bdi></td>
                  <td className={TD}>{day(inv.createdAt)}</td>
                  <td className={TD_NUM}>{kes(inv.amountKes)}</td>
                  <td className={TD}>
                    <Badge tone={inv.status === InvoiceStatus.PAID ? 'success' : inv.status === InvoiceStatus.OPEN ? 'warning' : 'neutral'}>
                      {t(`billing:invoices.status_${inv.status}`)}
                    </Badge>
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-2">
                      {onPay && inv.status === InvoiceStatus.OPEN && (
                        <Button aria-label={t('billing:invoices.payLabel', { number: inv.displayNumber })} onClick={() => onPay(inv)}>
                          {t('billing:invoices.pay')}
                        </Button>
                      )}
                      {/* C20 (D-131): every invoice as a PDF. P-b: open to a read-only company, so not gated on writing. */}
                      <Button
                        variant="ghost"
                        aria-label={t('billing:invoices.pdfLabel', { number: inv.displayNumber })}
                        loading={invoicePdf.busy && pdfInvoiceId === inv.id}
                        disabled={invoicePdf.busy}
                        onClick={() => {
                          setPdfInvoiceId(inv.id);
                          void invoicePdf.run(() => api.downloadInvoicePdf(inv.id));
                        }}
                      >
                        {t('billing:invoices.pdf')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {invoicePdf.error && <Alert>{invoicePdf.error}</Alert>}
      {hasMore && (
        <Button variant="ghost" className="min-h-11" loading={loadingMore} onClick={() => onLoadMore()}>{t('billing:invoices.more')}</Button>
      )}
    </Card>
  );
}
