/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { AssetCondition, COMPANY_WIDE_ROLES, dayInZone, formatInt, formatMoney, Role, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi, type AssetDetail as AssetDetailData, type Project } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AssetFormDialog, AssignDialog, InactiveBadge, ReturnDialog } from '../components/AssetDialogs';
import { Alert } from '../components/ui/Alert';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, TH_WRAPS, cellLabel,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { LoadingStatus } from '../components/ui/LoadingStatus';

/** A cell of the history: on a phone it is there only when there is something to say. */
const known = (value: unknown) => `${STACK_TD} align-top ${value ? STACK_LABEL : STACK_HIDE}`;

/**
 * One asset with its history, newest first as the server orders it (D-028). A stores manager may
 * assign units and return an assignment; every other role only reads. Figures are the server's: a STOREKEEPER's or
 * ACCOUNTANT's are their home project's only, with no available or value (O4, D-107), and those are not drawn.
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
  // O4 (D-107): a STOREKEEPER's or ACCOUNTANT's figures and history are their project's only; the subtitle says so.
  const projectScoped = session !== null && !COMPANY_WIDE_ROLES.includes(session.user.role as RoleValue);
  const [asset, setAsset] = useState<AssetDetailData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [returning, setReturning] = useState<{ id: string; issuedAt: string; qty: number } | null>(null);

  const [editing, setEditing] = useState(false);
  const [toggling, setToggling] = useState(false);
  // M22 Task 6 (D-190): Deactivate asks first, saying what happens; Reactivate needs no question.
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);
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
    setConfirmingDeactivate(false);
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
      setConfirmingDeactivate(false);
    }
  };

  if (!session) return null;
  const day = (iso: string) => dayInZone(iso, timeZone);
  return (
    <AppShell>
      <Page width="data">
        <Link className={BACK_LINK} to="/assets">{t('assets:back')}</Link>
        {/* Nothing to name (a wrong address, another project's record): the page still needs its one h1. */}
        {loadError && !asset && <PageHeader title={t('assets:title')} />}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {!asset && !loadError && <LoadingStatus shape="record" />}
        {asset && (
          <>
            <PageHeader
              title={<bdi>{asset.name}</bdi>}
              docTitle={asset.name}
              subtitle={
                projectScoped || !asset.active ? (
                  <>
                    {projectScoped && t('assets:introProject')}
                    {!asset.active && <> <InactiveBadge /></>}
                  </>
                ) : undefined
              }
              actions={canWrite && (
                <>
                  <Button variant="secondary" writes className="min-h-11" onClick={() => setEditing(true)}>{t('assets:form.edit')}</Button>
                  <Button variant="secondary" writes className="min-h-11" loading={toggling} onClick={() => (asset.active ? setConfirmingDeactivate(true) : void setActive(true))}>
                    {t(asset.active ? 'assets:deactivate' : 'assets:reactivate')}
                  </Button>
                  {/* A deactivated asset refuses new assignments (ASSET_INACTIVE); it can still be returned and read. */}
                  {asset.active && <Button writes className="min-h-11" onClick={() => setAssigning(true)}>{t('assets:assign.open')}</Button>}
                </>
              )}
            />
            {canWrite && <ReadOnlyReason />}
            {toggleError && <Alert>{toggleError}</Alert>}
            {asset.category && <p className="text-sm text-ink-muted"><bdi>{asset.category}</bdi></p>}
            <Card>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                {([
                  ['total', formatInt(asset.totalQty, locale)],
                  ['assigned', formatInt(asset.outstandingQty, locale)],
                  ['lost', formatInt(asset.lostQty, locale)],
                  ['available', asset.availableQty !== null ? formatInt(asset.availableQty, locale) : null],
                  ['unitPrice', formatMoney(asset.unitPrice, locale)],
                  ['value', asset.value !== null ? formatMoney(asset.value, locale) : null],
                ] as const).filter((fig): fig is readonly [typeof fig[0], string] => fig[1] !== null).map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-xs font-semibold text-ink-muted">{t(`assets:${key}`)}</dt>
                    <dd data-testid={`fig-${key}`} className="tabular-nums text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card title={t('assets:byCondition')}>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-ink sm:flex sm:flex-wrap">
                {Object.values(AssetCondition).map((c) => (
                  <li key={c}>{t(`assets:conditions.${c}`)}: <span className="tabular-nums">{formatInt(asset.byCondition[c] ?? 0, locale)}</span></li>
                ))}
              </ul>
            </Card>
            {asset.notes && <p className="text-sm text-ink-muted"><span className="font-semibold">{t('assets:notes')}: </span><bdi>{asset.notes}</bdi></p>}
            {asset.serialNumbers.length > 0 && (
              <p className="text-sm text-ink-muted">
                <span className="font-semibold">{t('assets:serials')}: </span>
                {asset.serialNumbers.map((s) => <span key={s} className="me-2 font-mono"><bdi>{s}</bdi></span>)}
              </p>
            )}

            <Card title={t('assets:history')}>
              {asset.assignments.length === 0 && <EmptyState title={t('assets:noHistory')} />}
              {asset.assignments.length > 0 && (
                <TableWrap label={t('assets:history')} className="-mx-4 sm:mx-0">
                  <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
                    <caption className="sr-only">{t('assets:history')}</caption>
                    <thead role="rowgroup" className={STACK_THEAD}>
                      <tr role="row">
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:issued')}</th>
                        <th role="columnheader" scope="col" className={`${TH_NUM} ${TH_WRAPS}`}>{t('assets:qty')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:to')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:issuedBy')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:expectedReturn')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:returned')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:condition')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:issueNotes')}</th>
                        <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}>{t('assets:returnNotes')}</th>
                        {canWrite && <th role="columnheader" scope="col" className={`${TH} ${TH_WRAPS}`}><span className="sr-only">{t('assets:actions')}</span></th>}
                      </tr>
                    </thead>
                    <tbody role="rowgroup" className={STACK_TBODY}>
                      {asset.assignments.map((a) => (
                        <tr key={a.id} role="row" data-testid="assignment-row" className={STACK_TR}>
                          <td role="cell" className={`${STACK_TD} ${STACK_LABEL} align-top`} {...cellLabel(t('assets:issued'))}>{day(a.issuedAt)}</td>
                          <td role="cell" className={`${STACK_TD_NUM} ${STACK_LABEL}`} {...cellLabel(t('assets:qty'))}>{formatInt(a.qty, locale)}</td>
                          <td role="cell" className={`${STACK_TD} order-first align-top font-semibold sm:order-none sm:font-normal ${STACK_FULL}`}>
                            {[a.projectName, a.personName].filter(Boolean).map((name) => <span key={name} className="me-2"><bdi>{name}</bdi></span>)}
                          </td>
                          <td role="cell" className={`${STACK_TD} ${STACK_LABEL} align-top`} {...cellLabel(t('assets:issuedBy'))}><bdi>{a.issuedByName}</bdi></td>
                          <td role="cell" className={known(a.expectedReturn)} {...cellLabel(t('assets:expectedReturn'))}>{a.expectedReturn ?? ''}</td>
                          <td role="cell" className={`${STACK_TD} ${STACK_LABEL} align-top`} {...cellLabel(t('assets:returned'))}>
                            {a.returnedAt ? (
                              <>{day(a.returnedAt)}{a.returnedByName && <> <bdi>({a.returnedByName})</bdi></>}</>
                            ) : t('assets:outstanding')}
                          </td>
                          <td role="cell" className={known(a.condition)} {...cellLabel(t('assets:condition'))}>{a.condition ? t(`assets:conditions.${a.condition}`) : ''}</td>
                          <td role="cell" className={`${known(a.notes)} ${STACK_FULL}`} {...cellLabel(t('assets:issueNotes'))} data-testid="issue-notes">{a.notes && <bdi>{a.notes}</bdi>}</td>
                          <td role="cell" className={`${known(a.returnNotes)} ${STACK_FULL}`} {...cellLabel(t('assets:returnNotes'))} data-testid="return-notes">{a.returnNotes && <bdi>{a.returnNotes}</bdi>}</td>
                          {canWrite && (
                            <td role="cell" className={`${STACK_TD} align-top ${a.returnedAt ? STACK_HIDE : STACK_FULL}`}>
                              {!a.returnedAt && (
                                <Button variant="secondary" size="sm" writes onClick={() => setReturning({ id: a.id, issuedAt: a.issuedAt, qty: a.qty })}>{t('assets:return.open')}</Button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Card>
            {confirmingDeactivate && (
              <ConfirmDialog
                title={t('assets:deactivateConfirm.title', { name: asset.name, interpolation: { escapeValue: false } })}
                body={t('assets:deactivateConfirm.body')}
                confirm={t('assets:deactivateConfirm.confirm')}
                confirmVariant="danger"
                busy={toggling}
                onCancel={() => setConfirmingDeactivate(false)}
                onConfirm={() => void setActive(false)}
              />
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
                issuedAt={returning.issuedAt}
                qty={returning.qty}
                onClose={() => setReturning(null)}
                onDone={() => { setReturning(null); void load(); }}
              />
            )}
          </>
        )}
      </Page>
    </AppShell>
  );
}
