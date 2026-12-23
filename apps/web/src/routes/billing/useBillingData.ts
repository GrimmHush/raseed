import { useCallback, useEffect, useRef, useState } from 'react';
import { PAGE_LIMIT_DEFAULT, type BillingPlan, type BillingSummary, type Invoice } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';

/** Everything the billing page reads: the plans, the summary, and Raseed's invoices a page at a time. */
export function useBillingData(signedIn: boolean) {
  const api = useApi();
  const { forError } = useErrorText();
  const [plans, setPlans] = useState<BillingPlan[] | null>(null);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  // M15 Task 13 (C12, D-129): invoices are read a page at a time, newest first; null once the last page is in.
  const [invoiceCursor, setInvoiceCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Bumped by each full read: a page asked for before it is dropped, so it never lands after a fresh first page.
  const invoiceReads = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    invoiceReads.current += 1;
    try {
      const [p, s, i] = await Promise.all([api.billingPlans(), api.billingSummary(), api.billingInvoicePage({ limit: PAGE_LIMIT_DEFAULT })]);
      setPlans(p.plans);
      setSummary(s);
      setInvoices(i.invoices);
      setInvoiceCursor(i.nextCursor);
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError]);

  /** The next page of invoices, appended below the ones shown. `report` gets the error text, or null. */
  const loadMoreInvoices = useCallback(async (report: (error: string | null) => void) => {
    if (invoiceCursor === null) return;
    const read = invoiceReads.current;
    setLoadingMore(true);
    try {
      const page = await api.billingInvoicePage({ limit: PAGE_LIMIT_DEFAULT, cursor: invoiceCursor });
      if (read !== invoiceReads.current) return;
      setInvoices((current) => [...current, ...page.invoices]);
      setInvoiceCursor(page.nextCursor);
      report(null);
    } catch (error) {
      report(forError(error));
    } finally {
      setLoadingMore(false);
    }
  }, [api, forError, invoiceCursor]);

  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  return { plans, summary, setSummary, invoices, hasMoreInvoices: invoiceCursor !== null, loadingMore, loadError, load, loadMoreInvoices };
}

export type BillingData = ReturnType<typeof useBillingData>;

/** What each version of the page is given once the first read is in. */
export interface BillingPageProps {
  plans: BillingPlan[];
  summary: BillingSummary;
  data: BillingData;
  companyName: string;
  day: (iso: string) => string;
}
