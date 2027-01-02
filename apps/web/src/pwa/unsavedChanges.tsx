import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UNSAFE_DataRouterContext, useBlocker, type Path } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { isUnloadWarningSuppressed, useAsksBeforeLeaving, useDirtyForm } from './dirtyForm';

export { suppressUnloadWarning } from './dirtyForm';

/**
 * M22 Task 5 (checklist 01, "unsaved changes warning"): a form with unsaved input asks before the user leaves it, in
 * the app (a link, the back button: React Router's blocker, in the page's own dialog) and on a tab close or reload
 * (`beforeunload`, the browser's own prompt). Opt-in per form, signed in only:
 *
 *   const { allowLeave, guard } = useUnsavedChanges(dirty);
 *   ... allowLeave(); void navigate('/next');   // the form's own navigation after a save is never blocked
 *   return <>...{guard}</>;                       // rendered once, outside the <form>
 *
 * A form that saves by itself passes `settling`, true while a save is on its way: a link pressed meanwhile waits for it, and
 * is followed as soon as nothing is left unsaved. It is asked about only when something is. A form that does not pass it asks
 * until it is answered. `holds` says whether something is still unsaved as such a form goes: then it was not all saved.
 * `onLeave` runs when the person answers that it may be lost: a form that keeps its input on the device lets go of it then.
 *
 * It also marks the form dirty for the update banner (useDirtyForm), so a Reload there still asks first. Log out waits for a save
 * and asks the same question (SignOutButton); a session that ends by itself does not.
 */
export function useUnsavedChanges(dirty: boolean, settling?: boolean, holds?: () => boolean, onLeave?: () => void): { allowLeave(): void; guard: ReactNode } {
  useDirtyForm(dirty);
  const { session } = useAuth();
  const [allowed, setAllowed] = useState(false);
  // Read at call time by the blocker and the unload listener: `allowLeave(); navigate()` run in one tick, before
  // React commits the `allowed` state, and the router asks its blocker synchronously inside navigate().
  const allowedRef = useRef(false);
  const active = dirty && !allowed && session !== null;
  useAsksBeforeLeaving(active, settling, holds);

  useEffect(() => {
    if (!active) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (allowedRef.current || isUnloadWarningSuppressed()) return;
      event.preventDefault();
      // Older browsers show the prompt only when returnValue is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);

  const allowLeave = useCallback(() => {
    allowedRef.current = true;
    setAllowed(true);
  }, []);

  return { allowLeave, guard: <UnsavedChangesGuard when={active} leaveAllowed={allowedRef} settling={settling} onLeave={onLeave} /> };
}

interface GuardProps { when: boolean; leaveAllowed?: { readonly current: boolean }; settling?: boolean; onLeave?: () => void }

/**
 * Asks before an in-app navigation to another path while `when` holds. Renders nothing outside a data router, so a
 * form under a test's MemoryRouter behaves as before. `leaveAllowed`, when given, is read at the moment of the
 * navigation (see useUnsavedChanges).
 */
export function UnsavedChangesGuard({ when, leaveAllowed, settling, onLeave }: GuardProps) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return dataRouter ? <BlockerPrompt when={when} leaveAllowed={leaveAllowed} settling={settling} onLeave={onLeave} /> : null;
}

function BlockerPrompt({ when, leaveAllowed, settling, onLeave }: GuardProps) {
  const { t } = useTranslation('common');
  const whenRef = useRef(when);
  // A layout effect, so the ref is current before any passive effect of the same commit navigates (RequireAuth's
  // <Navigate to="/login"> when the session ends).
  useLayoutEffect(() => {
    whenRef.current = when;
  }, [when]);
  const savesItself = settling !== undefined;
  // A stable function that reads the refs when the router asks: the registered blocker is the last committed one.
  // A new query is leaving too: /movements/new?retry=<id> and /movements/new are different forms (the entry form is
  // keyed by the retried issue and remounts). Only a change of the hash alone stays.
  const shouldBlock = useCallback(
    ({ currentLocation, nextLocation }: { currentLocation: Path; nextLocation: Path }) => {
      const block = whenRef.current && !leaveAllowed?.current
        && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search);
      // Back leaves the focus in a box, and leaving the box is what saves it: that save comes first, as it does for a link.
      if (block && savesItself && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return block;
    },
    [leaveAllowed, savesItself],
  );
  const blocker = useBlocker(shouldBlock);
  const allSaved = savesItself && !when;
  useEffect(() => {
    if (blocker.state === 'blocked' && allSaved) blocker.proceed();
  }, [blocker, allSaved]);
  // Once asked, it stays until it is answered or all is saved: what failed is sent again meanwhile.
  const [asking, setAsking] = useState(false);
  const ask = blocker.state === 'blocked' && !settling;
  useEffect(() => {
    if (ask) setAsking(true);
    else if (blocker.state !== 'blocked') setAsking(false);
  }, [ask, blocker.state]);
  if (blocker.state !== 'blocked' || allSaved || (settling && !asking)) return null;
  return (
    <ConfirmDialog
      title={t('unsaved.title')}
      body={t('unsaved.body')}
      confirm={t('unsaved.leave')}
      confirmVariant="danger"
      onCancel={() => blocker.reset()}
      onConfirm={() => { onLeave?.(); blocker.proceed(); }}
    />
  );
}
