import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';

/** What a number of extra seats or projects is held against: how many are used, and how many the plan itself gives. */
export interface Held {
  /** The extra ones, now or from the next payment. */
  owned: number;
  used: number;
  /** What the plan gives without extras; null when it has no limit. */
  included: number | null;
  /** The project, when these are its seats. */
  project?: { id: string; name: string };
}

/** The fewest extra ones that still cover what is used. */
export const neededOf = ({ used, included }: Held): number => (included === null ? 0 : Math.max(0, used - included));
/** Whether not even one extra can go. */
export const allInUse = (held: Held): boolean => held.owned > 0 && neededOf(held) >= held.owned;

const LINK = 'inline-flex min-h-11 items-center font-semibold underline';

/** Goes to where room is made: the project's people, or the projects. */
function MakeRoomLink({ project }: { project?: Held['project'] }) {
  const { t } = useTranslation('billing');
  return project
    ? <Link className={LINK} to={`/settings/users?project=${project.id}`}>{t('billing:inUse.openUsers')}</Link>
    : <Link className={LINK} to="/settings/projects">{t('billing:inUse.openProjects')}</Link>;
}

/** Beside a button that is off: everything is in use, and what frees some (D-233). */
export function InUseReason({ held, id }: { held: Held; id: string }) {
  const { t, i18n } = useTranslation('billing');
  const total = (held.included ?? 0) + held.owned;
  const count = { count: total, total: formatInt(total, i18n.language as LocaleValue) };
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 text-sm text-ink sm:justify-end">
      <p id={id}>{t(held.project ? 'billing:inUse.seatsShort' : 'billing:inUse.projectsShort', count)}</p>
      <span className="text-brand-700"><MakeRoomLink project={held.project} /></span>
    </div>
  );
}

/** In the dialog, when fewer were asked for than are used: how many are, and what to do first. */
export function InUseAlert({ held }: { held: Held }) {
  const { t, i18n } = useTranslation('billing');
  const n = (value: number) => formatInt(value, i18n.language as LocaleValue);
  const total = (held.included ?? 0) + held.owned;
  const free = Math.max(0, held.owned - neededOf(held));
  const kind = held.project ? 'seats' : 'projects';
  const nodes = { name: <bdi>{held.project?.name}</bdi> };
  return (
    <Alert tone="warning">
      <p className="font-semibold">
        {free === 0
          ? isolateValues(t, `billing:inUse.${kind}All`, nodes, { count: total, total: n(total) })
          : isolateValues(t, `billing:inUse.${kind}Some`, nodes, { count: total, used: n(held.used), total: n(total), free: n(free) })}
      </p>
      <p>{t(`billing:inUse.${kind}${free === 0 ? 'How' : 'HowMore'}`)}</p>
      <MakeRoomLink project={held.project} />
    </Alert>
  );
}
