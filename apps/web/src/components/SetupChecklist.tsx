import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Circle, CircleCheck } from 'lucide-react';
import { ACTIVATION, Role, formatInt, type DashboardSetup, type LocaleValue, type RoleValue } from '@raseed/shared';
import { focusMainHeading } from './RouteFocus';
import { Card } from './ui/Card';

/**
 * M18 Task 9 (D-173): the dismissal, per user. Kept at sign-out (not under LOCAL_USER_PREFIX), like the two-step
 * sign-in reminder's: a list that came back at every sign-in would not be dismissed. It holds "1", nothing else.
 */
export const SETUP_DISMISS_PREFIX = 'raseed.setupChecklistDismissed.';

function isDismissed(userId: string): boolean {
  try {
    return localStorage.getItem(SETUP_DISMISS_PREFIX + userId) !== null;
  } catch {
    return false;
  }
}

const LINK = 'inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline hover:text-brand-800';

interface Step {
  key: string;
  title: string;
  done: boolean;
  /** The viewer's own to do: the step's detail is a link for this role. A step with no link is shown to MANAGEMENT only. */
  actionable: boolean;
  detail: ReactNode;
}

/**
 * M18 Task 9 (audit-21 items 3 and 6; owner answers O2, Q2 and Q3; D-173), narrowed in M21 (owner ruling 2026-12-18):
 * the dashboard's setup checklist. MANAGEMENT sees every step and whether it is done. The stores manager sees only the
 * steps it can act on (the ones whose detail is a link for it: the items and the first receipt), counted on their
 * own. A step is a link only where the viewer's role may do the step (the `App.tsx` guards, and for projects and
 * users the MANAGEMENT-only POST routes), and plain text naming who does it otherwise. The order is the one D-015
 * forces: a project before the team, as each person is added with a home project. The card hides once every step is
 * done, or once this user dismisses it (localStorage only; no server state).
 */
export function SetupChecklist({ setup, role, userId }: { setup: DashboardSetup; role: RoleValue; userId: string }) {
  const { t, i18n } = useTranslation(['common']);
  const locale = i18n.language as LocaleValue;
  const [dismissed, setDismissed] = useState(() => isDismissed(userId));
  const management = role === Role.MANAGEMENT;
  const k = (key: string) => `common:dashboard.setup.${key}`;
  const link = (to: string, key: string) => <Link to={to} className={LINK}>{t(k(key))}</Link>;
  const text = (key: string) => <span>{t(k(key))}</span>;
  const goal = ACTIVATION.movements;
  const recorded = Math.min(setup.storekeeperMovements, goal);

  const allSteps: Step[] = [
    { key: 'company', title: t(k('company.title')), done: setup.companySaved, actionable: management, detail: management ? link('/settings/company', 'company.action') : text('company.other') },
    // Projects and users are created by MANAGEMENT alone (POST /projects, POST /users; review I1, Q2).
    { key: 'project', title: t(k('project.title')), done: setup.projects >= 1, actionable: management, detail: management ? link('/settings/projects', 'project.action') : text('project.other') },
    {
      key: 'team',
      title: t(k('team.title')),
      done: setup.users > 1,
      actionable: management,
      detail: !management ? text('team.other') : setup.projects >= 1 ? link('/settings/users', 'team.action') : text('team.needsProject'),
    },
    {
      key: 'items',
      title: t(k('items.title')),
      done: setup.items >= 1,
      actionable: !management,
      detail: management ? (
        <>{text('items.other')} {link('/items', 'items.view')}</>
      ) : (
        <>{link('/items/new', 'items.action')} {link('/imports/guide', 'items.import')}</>
      ),
    },
    {
      key: 'receipt',
      title: t(k('receipt.title')),
      done: setup.firstReceipt,
      actionable: !management,
      // The entry screen opens on RECEIPT, so the plain address is the receipt form.
      detail: management ? text('receipt.other') : link('/movements/new', 'receipt.action'),
    },
    {
      key: 'storekeepers',
      title: t(k('storekeepers.title'), { count: goal, n: formatInt(goal, locale) }),
      done: setup.storekeeperMovements >= goal,
      actionable: false,
      detail: <span>{t(k('storekeepers.count'), { count: recorded, n: formatInt(recorded, locale) })}</span>,
    },
  ];
  const steps = management ? allSteps : allSteps.filter((s) => s.actionable);
  const done = steps.filter((s) => s.done).length;
  if (dismissed || done === steps.length) return null;

  function dismiss() {
    try {
      localStorage.setItem(SETUP_DISMISS_PREFIX + userId, '1');
    } catch {
      // Storage blocked: it hides for this page view only.
    }
    setDismissed(true);
    // The button that had focus is gone with the card: focus goes to the screen's heading, not to the page body.
    focusMainHeading();
  }

  return (
    <Card
      tour="setup"
      title={t(k('title'))}
      actions={
        <button type="button" onClick={dismiss} className="min-h-11 px-2 text-sm text-ink-muted underline hover:text-ink">
          {t(k('dismiss'))}
        </button>
      }
    >
      <div data-testid="setup-checklist">
        <p className="text-sm text-ink-muted">
          {t(k('intro'))} <span className="font-semibold text-ink">{t(k('progress'), { done: formatInt(done, locale), total: formatInt(steps.length, locale) })}</span>
        </p>
        <ol className="mt-3 divide-y divide-slate-100">
          {steps.map((s) => (
            <li key={s.key} data-step={s.key} data-done={s.done} className="flex items-start gap-3 py-2">
              {s.done ? (
                <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success-700" />
              ) : (
                <Circle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ink-subtle" />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className={`text-sm font-semibold ${s.done ? 'text-ink-muted' : 'text-ink'}`}>
                  <span className="sr-only">{t(k(s.done ? 'done' : 'todo'))} </span>
                  {s.title}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 text-sm text-ink-muted">{s.detail}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
