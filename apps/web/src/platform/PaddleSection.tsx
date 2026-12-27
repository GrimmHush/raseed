/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useTranslation } from 'react-i18next';
import { DEFAULT_TIMEZONE, dayInZone, formatMoney, type LocaleValue, type PlatformCompanyDetail } from '@raseed/shared';
import { Card } from '../components/ui/Card';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, cellLabel,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';

/** M31 (D-203): the company's card subscription and payments through Paddle. Refunds are made in Paddle and shown here. */
export function PaddleSection({ paddle }: { paddle: PlatformCompanyDetail['paddle'] }) {
  const { t, i18n } = useTranslation(['platform', 'common']);
  // With the currency code, as Paddle's own dashboard shows it: the two are read side by side.
  const amount = (minor: number, currency: string) => `${currency} ${formatMoney(minor / 100, i18n.language as LocaleValue)}`;
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const { subscription, subscriptionId, payments, unapplied } = paddle;
  if (!subscription && payments.length === 0) return null;
  return (
    <Card title={t('detail.paddle.title')}>
      <p className="text-sm text-ink-muted">{t('detail.paddle.hint')}</p>
      {subscription ? (
        <p className="mt-3 text-md text-ink">
          {[
            t(`detail.paddle.status.${subscription.status}`),
            subscription.nextBilledAt && t('detail.paddle.next', { day: day(subscription.nextBilledAt) }),
            subscription.cancelsAt && t('detail.paddle.cancels', { day: day(subscription.cancelsAt) }),
          ].filter(Boolean).join(t('common:nav.listSeparator'))}
          <span className="block break-words text-xs text-ink-muted"><bdi>{subscriptionId}</bdi></span>
        </p>
      ) : <p className="mt-3 text-md">{t('detail.paddle.none')}</p>}
      {payments.length > 0 && (
        <TableWrap label={t('detail.paddle.title')} className="-mx-4 mt-3 sm:mx-0">
          <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
            <caption className="sr-only">{t('detail.paddle.title')}</caption>
            <thead role="rowgroup" className={STACK_THEAD}>
              <tr role="row">
                <th role="columnheader" scope="col" className={TH}>{t('detail.col.date')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('detail.paddle.origin')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('detail.col.refunded')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('detail.col.applied')}</th>
                <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.col.amount')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={STACK_TBODY}>
              {payments.map((p) => {
                const refused = unapplied[p.id];
                return (
                  <tr key={p.id} role="row" className={STACK_TR}>
                    <td role="cell" className={`${STACK_TD} align-top tabular-nums`}><bdi>{day(p.paidAt)}</bdi></td>
                    <td role="cell" className={`${STACK_TD} align-top`}>
                      {/* An origin a newer Paddle sends is shown as its own word. */}
                      {t(`detail.paddle.origins.${p.origin}`, { defaultValue: p.origin })}
                      {p.invoiceNumber && <span className="block text-xs text-ink-muted"><bdi>{p.invoiceNumber}</bdi></span>}
                    </td>
                    <td role="cell" className={`${STACK_TD} align-top ${p.adjustments.length === 0 ? STACK_HIDE : `${STACK_LABEL} order-last sm:order-none`}`} {...cellLabel(t('detail.col.refunded'))}>
                      {p.adjustments.length === 0 ? t('none') : p.adjustments.map((a, i) => (
                        <span key={i} className="block tabular-nums"><bdi>{`${a.action} ${amount(a.totalMinor, p.currency)} (${a.status})`}</bdi></span>
                      ))}
                    </td>
                    <td role="cell" className={`${STACK_TD} align-top ${refused ? `${STACK_FULL} order-last text-warning-700 sm:order-none` : STACK_HIDE}`}>{refused ? t('detail.unapplied', { reason: refused }) : t('detail.applied')}</td>
                    <td role="cell" className={`${STACK_TD_NUM} align-top font-semibold`}><bdi>{amount(p.totalMinor, p.currency)}</bdi></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Card>
  );
}
