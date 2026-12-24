import { useTranslation } from 'react-i18next';
import { DEFAULT_TIMEZONE, dayInZone, formatMoney, type LocaleValue, type PlatformCompanyDetail } from '@raseed/shared';
import { TableWrap } from '../components/ui/TableWrap';

const th = 'p-2 text-start font-semibold text-ink-muted';
const td = 'p-2 align-top';

/** M31 (D-203): the company's card subscription and payments through Paddle. Refunds are made in Paddle and shown here. */
export function PaddleSection({ paddle }: { paddle: PlatformCompanyDetail['paddle'] }) {
  const { t, i18n } = useTranslation('platform');
  // With the currency code, as Paddle's own dashboard shows it: the two are read side by side.
  const amount = (minor: number, currency: string) => `${currency} ${formatMoney(minor / 100, i18n.language as LocaleValue)}`;
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const { subscription, subscriptionId, payments, unapplied } = paddle;
  if (!subscription && payments.length === 0) return null;
  return (
    <section aria-labelledby="paddle-title" className="space-y-3 rounded-card border border-slate-200 bg-white p-4">
      <h2 id="paddle-title" className="text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('detail.paddle.title')}</h2>
      <p className="text-sm text-ink-muted">{t('detail.paddle.hint')}</p>
      {subscription ? (
        <p className="text-sm">
          <bdi>{subscriptionId}</bdi> · {t(`detail.paddle.status.${subscription.status}`)}
          {subscription.nextBilledAt && <> · {t('detail.paddle.next', { day: day(subscription.nextBilledAt) })}</>}
          {subscription.cancelsAt && <> · {t('detail.paddle.cancels', { day: day(subscription.cancelsAt) })}</>}
        </p>
      ) : <p className="text-sm">{t('detail.paddle.none')}</p>}
      {payments.length > 0 && (
        <TableWrap label={t('detail.paddle.title')}>
          <table aria-labelledby="paddle-title" className="w-full text-sm">
            <thead><tr className="border-b border-slate-200">
              <th scope="col" className={th}>{t('detail.col.date')}</th>
              <th scope="col" className={th}>{t('detail.paddle.origin')}</th>
              <th scope="col" className="p-2 text-end font-semibold text-ink-muted">{t('detail.col.amount')}</th>
              <th scope="col" className={th}>{t('detail.col.refunded')}</th>
              <th scope="col" className={th}>{t('detail.col.applied')}</th>
            </tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 last:border-0">
                  <td className={`${td} tabular-nums`}>{day(p.paidAt)}</td>
                  <td className={td}><bdi>{p.origin}</bdi>{p.invoiceNumber && <span className="block text-ink-muted"><bdi>{p.invoiceNumber}</bdi></span>}</td>
                  <td className={`${td} text-end tabular-nums`}><bdi>{amount(p.totalMinor, p.currency)}</bdi></td>
                  <td className={td}>
                    {p.adjustments.length === 0 ? t('none') : p.adjustments.map((a, i) => (
                      <bdi key={i} className="block tabular-nums">{`${a.action} ${amount(a.totalMinor, p.currency)} (${a.status})`}</bdi>
                    ))}
                  </td>
                  <td className={td}>{unapplied[p.id] ? t('detail.unapplied', { reason: unapplied[p.id] }) : t('detail.applied')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  );
}
