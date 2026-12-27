/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, IMPORT_TEMPLATES, ImportKind, Role, type ImportKindValue, type LocaleValue } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { AppShell } from '../components/shell/AppShell';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { STACK_FULL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_THEAD, STACK_TR, TABLE, TH } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Page } from '../components/ui/Page';
import { buttonLinkClass } from '../components/ui/Button';

const STEPS = [1, 2, 3, 4, 5, 6] as const;
const RULES = ['dates', 'numbers', 'booleans', 'formulas'] as const;
/** The order the guide recommends (D-041): each file names what the earlier ones created. */
const ORDER: ImportKindValue[] = [ImportKind.ITEMS, ImportKind.OPENING_BALANCES, ImportKind.MOVEMENTS, ImportKind.ASSETS, ImportKind.PLAN_LINES];
/** The kinds whose templates carry company custom field columns (D-041, A6). */
const WITH_CUSTOM = new Set<ImportKindValue>([ImportKind.ITEMS, ImportKind.MOVEMENTS]);

const SECTION = 'rounded-card bg-card p-4 shadow-card sm:p-6';

/**
 * The in-app import guide (HANDOVER section 10): six steps with screenshots in the reader's language,
 * then a column reference generated from IMPORT_TEMPLATES so it cannot drift from the templates, then
 * the import order. Read-only and makes no API call, so MANAGEMENT can read it although every
 * /imports API route is the stores manager's (D-039).
 */
export function ImportGuide() {
  const { t, i18n } = useTranslation(['guide', 'imports']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const ar = locale === 'ar';
  const canImport = session?.user.role === Role.STORES_MANAGER;
  // The caps come from the API's own constants (D-039), so the guide cannot state other ones.
  const limits = { rows: formatInt(IMPORT_MAX_ROWS, locale), mb: formatInt(IMPORT_MAX_FILE_BYTES / (1024 * 1024), locale) };

  return (
    <AppShell>
      <Page width="reading">
        <PageHeader
          title={t('title')}
          subtitle={t('intro')}
          actions={canImport && (
            <Link to="/imports" className={buttonLinkClass('primary')}>
              {t('openCentre')}
            </Link>
          )}
        />

        <ol aria-label={t('stepsLabel')} className="space-y-6">
          {STEPS.map((n) => {
            const title = t(`steps.${n}.title`);
            return (
              <li key={n} className={SECTION}>
                <p className="text-sm font-semibold text-brand-700">{t('step', { n: formatInt(n, locale) })}</p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">{title}</h2>
                <p className="mt-2 text-ink-muted">{t(`steps.${n}.body`)}</p>
                {n === 3 && (
                  <ul className="mt-2 list-disc space-y-1 ps-6 text-sm text-ink-muted">
                    {RULES.map((rule) => <li key={rule}>{t(`steps.3.rules.${rule}`, rule === 'formulas' ? limits : undefined)}</li>)}
                  </ul>
                )}
                <img
                  src={`/guide/${locale}/step-${n}.png`}
                  alt={t('screenshot', { title })}
                  width={1280}
                  height={800}
                  loading="lazy"
                  className="mt-4 h-auto w-full rounded-control border border-slate-200"
                />
              </li>
            );
          })}
        </ol>

        <Card title={t('columns.title')} className="space-y-6">
          <p className="text-sm text-ink-muted">{t('columns.intro')}</p>
          {ORDER.map((kind) => {
            const template = IMPORT_TEMPLATES[kind];
            return (
              <div key={kind} className="space-y-2">
                <TableWrap label={t(`imports:kinds.${kind}`)} className="-mx-4 sm:mx-0">
                  <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
                    <caption className="block px-4 pb-2 text-start text-lg font-semibold text-ink sm:table-caption sm:px-0">{t(`imports:kinds.${kind}`)}</caption>
                    <thead role="rowgroup" className={STACK_THEAD}>
                      <tr role="row">
                        <th role="columnheader" scope="col" className={TH}>{t('columns.column')}</th>
                        <th role="columnheader" scope="col" className={TH}>{t('columns.status')}</th>
                        <th role="columnheader" scope="col" className={TH}>{t('columns.help')}</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup" className={STACK_TBODY}>
                      {template.columns.map((c) => (
                        <tr role="row" key={c.key} className={STACK_TR}>
                          <td role="cell" className={`${STACK_TD} align-top font-semibold`}>
                            <span>{ar ? c.labelAr : c.labelEn}</span>
                            {c.required && <span aria-hidden="true" className="text-danger-700"> *</span>}
                          </td>
                          <td role="cell" className={`${STACK_TD} text-end align-top sm:text-start ${c.required ? 'font-semibold text-danger-700' : 'text-ink-muted'}`}>
                            {c.required ? t('columns.required') : t('columns.optional')}
                          </td>
                          <td role="cell" className={`${STACK_TD} -mt-2 align-top text-ink-muted ${STACK_FULL}`}>{ar ? c.helpAr : c.helpEn}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                {template.needsProject && <p className="text-sm text-ink-muted">{t('columns.needsProject')}</p>}
                {WITH_CUSTOM.has(kind) && <p className="text-sm text-ink-muted">{t('columns.custom')}</p>}
              </div>
            );
          })}
        </Card>

        <Card title={t('notes.title')} className="space-y-2">
          <ul className="list-disc space-y-1 ps-6 text-ink-muted">
            <li>{t('notes.openingDate')}</li>
            <li>{t('notes.reimport')}</li>
          </ul>
        </Card>

        <Card title={t('order.title')} className="space-y-2">
          <p className="text-ink-muted">{t('order.intro')}</p>
          <ol className="list-decimal space-y-1 ps-6 text-ink">
            {ORDER.map((kind) => <li key={kind}>{t(`imports:kinds.${kind}`)}</li>)}
          </ol>
          <p className="text-ink-muted">{t('order.day')}</p>
        </Card>
      </Page>
    </AppShell>
  );
}
