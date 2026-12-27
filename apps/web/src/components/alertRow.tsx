import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertType, formatInt, formatMoney, formatQty, type LocaleValue } from '@raseed/shared';
import type { AlertRow } from '../api/queries';
import { isolateValues } from './isolateName';
import { displayName } from './itemName';

/** The link's words for an alert that names no item. */
const OPEN_LABEL: Partial<Record<string, string>> = {
  [AlertType.EDIT_REQUESTS_PENDING]: 'alerts:openRequests',
  [AlertType.EDIT_REQUESTS_DECIDED]: 'alerts:openRequests',
  [AlertType.TRANSFER_OVERDUE]: 'alerts:openTransfer',
  [AlertType.TRANSFER_SHORT]: 'alerts:openTransfer',
};

/** Where an alert belongs. Unknown future types fall back to whatever ids the row carries, else nowhere. */
export function targetOf(a: AlertRow): string | null {
  switch (a.type) {
    case AlertType.PLAN_REACHED:
    case AlertType.PLAN_EXCEEDED:
      // The plan of the alert's own project: the plan page preselects it from the query.
      return a.projectId ? `/plan?projectId=${encodeURIComponent(a.projectId)}` : '/plan';
    case AlertType.EDIT_REQUESTS_PENDING:
    case AlertType.EDIT_REQUESTS_DECIDED:
      return '/edit-requests';
    default:
      if (a.transferId) return `/transfers/${a.transferId}`;
      // The card of the alert's own project: ItemCard reads its project filter from the query.
      if (a.itemId) return `/items/${a.itemId}/card${a.projectId ? `?projectId=${encodeURIComponent(a.projectId)}` : ''}`;
      return null;
  }
}

/** What an alert says in the reader's language: its link's words, and its figures as given. */
export function useAlertWords(): { labelOf: (a: AlertRow) => string; labelNode: (a: AlertRow) => ReactNode; factsOf: (a: AlertRow) => ReactNode[] } {
  const { t, i18n } = useTranslation(['alerts', 'common']);
  const locale = i18n.language as LocaleValue;
  const labelOf = (a: AlertRow): string => {
    const name = a.itemId ? displayName({ nameEn: a.itemNameEn ?? null, nameAr: a.itemNameAr ?? null }, locale) : '';
    return a.itemCode ? `${a.itemCode}${name ? ` ${name}` : ''}` : name || t(OPEN_LABEL[a.type] ?? 'alerts:open');
  };
  /** The label on screen. Code and name are isolated apart: in one run a Latin code turned an Arabic name round it. */
  const labelNode = (a: AlertRow): ReactNode => {
    const label = labelOf(a);
    if (!a.itemCode || label === a.itemCode) return <bdi>{label}</bdi>;
    // One element, so that the space survives a flex parent.
    return <span><bdi>{a.itemCode}</bdi> <bdi>{label.slice(a.itemCode.length + 1)}</bdi></span>;
  };
  const factsOf = (a: AlertRow): ReactNode[] => {
    const out: ReactNode[] = [];
    // The project is the row's sub-heading, so it is not repeated here.
    if (a.type === AlertType.EDIT_REQUESTS_PENDING || a.type === AlertType.EDIT_REQUESTS_DECIDED) {
      if (a.qty !== undefined) out.push(t('alerts:facts.count', { value: formatInt(Number(a.qty), locale) }));
    } else if (a.qty !== undefined) out.push(t('alerts:facts.qty', { value: formatQty(a.qty, locale) }));
    if (a.threshold !== undefined) {
      const planRow = a.type === AlertType.PLAN_REACHED || a.type === AlertType.PLAN_EXCEEDED;
      out.push(t(planRow ? 'alerts:facts.planned' : 'alerts:facts.threshold', { value: formatQty(a.threshold, locale) }));
    }
    // A calendar day already in the company zone (D-024): shown as given, never re-zoned. Isolated: after an Arabic word
    // its parts would read the other way round.
    if (a.date) out.push(isolateValues(t, 'alerts:facts.date', { value: <bdi>{a.date}</bdi> }));
    if (a.value !== undefined) out.push(t('alerts:facts.value', { value: formatMoney(a.value, locale) }));
    return out;
  };
  return { labelOf, labelNode, factsOf };
}
