import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { AssetCondition, dayInZone, formatInt, formatMoney, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type AssetDetail as AssetDetailData, type Project } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { AssetFormDialog, AssignDialog, InactiveBadge, ReturnDialog } from '../components/AssetDialogs';
import { Alert } from '../components/ui/Alert';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Button } from '../components/ui/Button';

/**
 * One asset with its full history, newest first as the server orders it (D-028). A stores manager may
 * assign units and return an assignment; every other role only reads. Figures are the server's.
 */
export function AssetDetail() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation(['assets', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const canWrite = session?.user.role === Role.STORES_MANAGER;
  const [asset, setAsset] = useState<AssetDetailData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [returning, setReturning] = useState<{ id: string; qty: number } | null>(null);

  const [editing, setEditing] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  // Only the latest read may set state: navigating from one asset to another must not let the first,
  // slower response replace the second (Assign and Return act on the asset on screen).
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const result = await api.getAsset(id);
      if (mine !== latest.current) return;
      setAsset(result);
      setLoadError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setAsset(null);
      setLoadError(forError(failure));
    }
  }, [api, forError, id]);
  const signedIn = session !== null;
  useEffect(() => {
    // A different asset: nothing of the previous one (or its dialogs) stays on screen while this one loads.
    setAsset(null);
    setLoadError(null);
    setAssigning(false);
    setReturning(null);
    setEditing(false);
    setToggling(false);
    setToggleError(null);
  }, [id]);
  useEffect(() => { if (signedIn) void load(); }, [load, signedIn]);

  // Only the manager assigns, so only the manager needs the project list for the picker.
  useEffect(() => {
    if (!signedIn || !canWrite) return;
    let live = true;
    api.listProjects().then(({ projects: list }) => { if (live) setProjects(list); }, () => undefined);
    return () => { live = false; };
  }, [api, signedIn, canWrite]);

  /** Deactivate or reactivate. The asset on screen stays as it was until the server has answered and the re-read lands. */
  const setActive = async (active: boolean) => {
    if (!asset) return;
    setToggling(true);
    setToggleError(null);
    try {
      await api.updateAsset(asset.id, { active });
      await load();
    } catch (failure) {
      setToggleError(forError(failure));
    } finally {
      setToggling(false);
    }
  };

  if (!session) return null;
  const day = (iso: string) => dayInZone(iso, timeZone);
  const th = 'px-3 py-2 text-start text-xs font-semibold text-slate-600';
  const td = 'px-3 py-2 text-start align-top tabular-nums';
  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <Link className="text-sm text-brand-700 underline" to="/assets">{t('assets:back')}</Link>
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {asset && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold text-slate-900">
                <bdi>{asset.name}</bdi>
                {!asset.active && <InactiveBadge />}
              </h1>
              {canWrite && (
                <div className="flex gap-2">
                  <Button variant="ghost" writes className="min-h-11" onClick={() => setEditing(true)}>{t('assets:form.edit')}</Button>
                  <Button variant="ghost" writes className="min-h-11" loading={toggling} onClick={() => void setActive(!asset.active)}>
                    {t(asset.active ? 'assets:deactivate' : 'assets:reactivate')}
                  </Button>
                  {/* A deactivated asset refuses new assignments (ASSET_INACTIVE); it can still be returned and read. */}
                  {asset.active && <Button writes className="min-h-11" onClick={() => setAssigning(true)}>{t('assets:assign.open')}</Button>}
                </div>
              )}
            </div>
            {canWrite && <ReadOnlyReason />}
            {toggleError && <Alert>{toggleError}</Alert>}
            {asset.category && <p className="text-sm text-slate-600"><bdi>{asset.category}</bdi></p>}
            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-3">
              {([
                ['total', formatInt(asset.totalQty, locale)],
                ['assigned', formatInt(asset.outstandingQty, locale)],
                ['lost', formatInt(asset.lostQty, locale)],
                ['available', formatInt(asset.availableQty, locale)],
                ['unitPrice', formatMoney(asset.unitPrice, locale)],
                ['value', formatMoney(asset.value, locale)],
              ] as const).map(([key, value]) => (
                <div key={key}>
                  <dt className="text-xs font-semibold text-slate-600">{t(`assets:${key}`)}</dt>
                  <dd data-testid={`fig-${key}`} className="tabular-nums text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
            <section className="space-y-1 text-sm">
              <h2 className="font-semibold text-slate-700">{t('assets:byCondition')}</h2>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-slate-900">
                {Object.values(AssetCondition).map((c) => (
                  <li key={c}>{t(`assets:conditions.${c}`)}: <span className="tabular-nums">{formatInt(asset.byCondition[c] ?? 0, locale)}</span></li>
                ))}
              </ul>
            </section>
            {asset.notes && <p className="text-sm text-slate-700"><span className="font-semibold">{t('assets:notes')}: </span><bdi>{asset.notes}</bdi></p>}
            {asset.serialNumbers.length > 0 && (
              <p className="text-sm text-slate-700">
                <span className="font-semibold">{t('assets:serials')}: </span>
                {asset.serialNumbers.map((s) => <bdi key={s} className="me-2 font-mono">{s}</bdi>)}
              </p>
            )}

            <h2 className="text-lg font-semibold text-slate-900">{t('assets:history')}</h2>
            {asset.assignments.length === 0 && <p className="text-slate-600">{t('assets:noHistory')}</p>}
            {asset.assignments.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th scope="col" className={th}>{t('assets:issued')}</th>
                      <th scope="col" className={th}>{t('assets:qty')}</th>
                      <th scope="col" className={th}>{t('assets:to')}</th>
                      <th scope="col" className={th}>{t('assets:issuedBy')}</th>
                      <th scope="col" className={th}>{t('assets:expectedReturn')}</th>
                      <th scope="col" className={th}>{t('assets:returned')}</th>
                      <th scope="col" className={th}>{t('assets:condition')}</th>
                      <th scope="col" className={th}>{t('assets:issueNotes')}</th>
                      <th scope="col" className={th}>{t('assets:returnNotes')}</th>
                      {canWrite && <th scope="col" className={th}><span className="sr-only">{t('assets:actions')}</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {asset.assignments.map((a) => (
                      <tr key={a.id} data-testid="assignment-row" className="text-slate-900">
                        <td className={td}>{day(a.issuedAt)}</td>
                        <td className={td}>{formatInt(a.qty, locale)}</td>
                        <td className={td}>
                          {[a.projectName, a.personName].filter(Boolean).map((name) => <bdi key={name} className="me-2">{name}</bdi>)}
                        </td>
                        <td className={td}><bdi>{a.issuedByName}</bdi></td>
                        <td className={td}>{a.expectedReturn ?? ''}</td>
                        <td className={td}>
                          {a.returnedAt ? (
                            <>{day(a.returnedAt)}{a.returnedByName && <> <bdi>({a.returnedByName})</bdi></>}</>
                          ) : t('assets:outstanding')}
                        </td>
                        <td className={td}>{a.condition ? t(`assets:conditions.${a.condition}`) : ''}</td>
                        <td className={td} data-testid="issue-notes">{a.notes && <bdi>{a.notes}</bdi>}</td>
                        <td className={td} data-testid="return-notes">{a.returnNotes && <bdi>{a.returnNotes}</bdi>}</td>
                        {canWrite && (
                          <td className={td}>
                            {!a.returnedAt && (
                              <Button variant="ghost" writes className="min-h-11" onClick={() => setReturning({ id: a.id, qty: a.qty })}>{t('assets:return.open')}</Button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {editing && (
              <AssetFormDialog
                asset={asset}
                details={{ notes: asset.notes, serialNumbers: asset.serialNumbers }}
                onClose={() => setEditing(false)}
                onDone={() => { setEditing(false); void load(); }}
              />
            )}
            {assigning && (
              <AssignDialog
                assetId={asset.id}
                assetName={asset.name}
                projects={projects}
                onClose={() => setAssigning(false)}
                onDone={() => { setAssigning(false); void load(); }}
              />
            )}
            {returning && (
              <ReturnDialog
                assignmentId={returning.id}
                qty={returning.qty}
                onClose={() => setReturning(null)}
                onDone={() => { setReturning(null); void load(); }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
