import { useTranslation } from 'react-i18next';
import { InvoiceStatus, type Invoice } from '@raseed/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';
import { TableWrap } from '../../components/ui/TableWrap';
import { useInvoicePdf } from './useInvoicePdf';

/** Raseed's own invoices, on the invoice page; the card page lists them with the payments (PaymentsCard). */
export function InvoicesCard({ title, invoices, kes, day, hasMore, loadingMore, onLoadMore, onPay }: {
  title: string;
  invoices: readonly Invoice[];
  kes: (amount: number) => string;
  day: (iso: string) => string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onPay: (invoice: Invoice) => void;
}) {
  const { t } = useTranslation('billing');
  const { error, pdfButton } = useInvoicePdf();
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
                      {inv.status === InvoiceStatus.OPEN && (
                        <Button aria-label={t('billing:invoices.payLabel', { number: inv.displayNumber })} onClick={() => onPay(inv)}>
                          {t('billing:invoices.pay')}
                        </Button>
                      )}
                      {pdfButton(inv)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {error && <Alert>{error}</Alert>}
      {hasMore && (
        <Button variant="secondary" className="min-h-11" loading={loadingMore} onClick={() => onLoadMore()}>{t('billing:invoices.more')}</Button>
      )}
    </Card>
  );
}
