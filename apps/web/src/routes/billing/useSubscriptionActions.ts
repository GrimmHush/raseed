import type { BillingPlan, CancelInput } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useSubscription } from '../../auth/useSubscription';
import { useLegalStatus } from '../../components/shell/LegalStatus';
import type { Act } from './useBillingAct';
import type { BillingData } from './useBillingData';

/** The calls that charge nothing, the same whoever takes the payments. */
export function useSubscriptionActions(act: Act, { setSummary, load }: BillingData) {
  const api = useApi();
  const { refetch } = useSubscription();
  // M17b: a cancel or undo changes which terms banner applies (O2), so the terms status is read again.
  const { reload: reloadLegalStatus } = useLegalStatus();

  /** Any plan in the trial; a smaller one while active. */
  const choosePlan = (planId: BillingPlan['id']) =>
    act(async () => {
      setSummary(await api.billingChangePlan({ planId }));
      await refetch();
    });

  /** Any count while TRIALING, lowering only afterwards (the server decides). */
  const setExtraProjects = (count: number) =>
    act(async () => {
      await api.billingSetExtraProjects(count);
      await load();
    });

  /** The same for one project's seats (D-233). */
  const setExtraSeats = (projectId: string, extraSeats: number) =>
    act(async () => {
      await api.billingSetExtraSeats({ projectId, extraSeats });
      await load();
    });

  const cancel = (why: Omit<CancelInput, 'confirm'>) =>
    act(async () => {
      setSummary(await api.billingCancel(why));
      await refetch();
      await reloadLegalStatus();
    }, 'cancel');

  const undoCancel = () =>
    act(async () => {
      setSummary(await api.billingUndoCancel());
      await refetch();
      await reloadLegalStatus();
    }, 'undo');

  const requestExport = () =>
    act(async () => {
      setSummary(await api.billingRequestExport());
    });

  return { choosePlan, setExtraProjects, setExtraSeats, cancel, undoCancel, requestExport };
}
