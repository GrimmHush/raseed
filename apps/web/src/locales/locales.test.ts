import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@raseed/shared';
import enCommon from './en/common.json';
import enAuth from './en/auth.json';
import enErrors from './en/errors.json';
import enSettings from './en/settings.json';
import enCatalog from './en/catalog.json';
import enMovements from './en/movements.json';
import enTransfers from './en/transfers.json';
import enPlan from './en/plan.json';
import enAlerts from './en/alerts.json';
import arAlerts from './ar/alerts.json';
import enAssets from './en/assets.json';
import arAssets from './ar/assets.json';
import arCommon from './ar/common.json';
import arAuth from './ar/auth.json';
import arErrors from './ar/errors.json';
import arSettings from './ar/settings.json';
import arCatalog from './ar/catalog.json';
import arMovements from './ar/movements.json';
import arTransfers from './ar/transfers.json';
import arPlan from './ar/plan.json';
import enImports from './en/imports.json';
import arImports from './ar/imports.json';
import enGuide from './en/guide.json';
import arGuide from './ar/guide.json';
import enOffline from './en/offline.json';
import arOffline from './ar/offline.json';
import enBilling from './en/billing.json';
import arBilling from './ar/billing.json';
import enLanding from './en/landing.json';
import arLanding from './ar/landing.json';
import enLegal from './en/legal.json';
import arLegal from './ar/legal.json';
import enReports from './en/reports.json';
import arReports from './ar/reports.json';
import enPlatform from './en/platform.json';
import arPlatform from './ar/platform.json';
import arAll from './ar/index';

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

/** Every leaf as [dotted.key, value], however deeply nested. */
function leaves(obj: Record<string, unknown>, prefix = ''): [string, unknown][] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? leaves(v as Record<string, unknown>, `${prefix}${k}.`) : [[`${prefix}${k}`, v] as [string, unknown]],
  );
}

const pairs = [
  ['common', enCommon, arCommon],
  ['auth', enAuth, arAuth],
  ['errors', enErrors, arErrors],
  ['settings', enSettings, arSettings],
  ['catalog', enCatalog, arCatalog],
  ['movements', enMovements, arMovements],
  ['transfers', enTransfers, arTransfers],
  ['plan', enPlan, arPlan],
  ['assets', enAssets, arAssets],
  ['alerts', enAlerts, arAlerts],
  ['imports', enImports, arImports],
  ['guide', enGuide, arGuide],
  ['offline', enOffline, arOffline],
  ['billing', enBilling, arBilling],
  ['landing', enLanding, arLanding],
  ['legal', enLegal, arLegal],
  ['reports', enReports, arReports],
  ['platform', enPlatform, arPlatform],
] as const;

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const pluralBases = (obj: Record<string, unknown>) =>
  [...new Set(flatten(obj).filter((k) => PLURAL_SUFFIX.test(k)).map((k) => k.replace(PLURAL_SUFFIX, '')))];

describe('locale catalogues', () => {
  it('uses one Arabic term per concept', () => {
    const files = import.meta.glob('./ar/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, unknown>>;
    expect(Object.keys(files).length).toBeGreaterThan(0);
    const offenders = Object.entries(files).flatMap(([file, cat]) =>
      leaves(cat)
        .filter(([, v]) => typeof v === 'string' && /المؤسسية|قيد النقل/.test(v))
        .map(([k, v]) => `${file} ${k}: ${v}`),
    );
    expect(offenders).toEqual([]);
  });

  // Plural forms differ by language (English has two, Arabic six), so parity is
  // on the key with its plural suffix removed; the next test checks each form set.
  it.each(pairs)('%s has identical keys in both languages', (_name, en, ar) => {
    const base = (obj: Record<string, unknown>) => [...new Set(flatten(obj).map((k) => k.replace(PLURAL_SUFFIX, '')))].sort();
    expect(base(ar as Record<string, unknown>)).toEqual(base(en as Record<string, unknown>));
  });

  it.each(pairs)('%s carries every plural form its language needs', (_name, en, ar) => {
    // i18next falls back to another form silently, which in Arabic means wrong grammar.
    const forms = (obj: Record<string, unknown>, base: string) =>
      flatten(obj).filter((k) => k.startsWith(`${base}_`) && PLURAL_SUFFIX.test(k)).map((k) => k.slice(base.length + 1)).sort();
    for (const base of pluralBases(en as Record<string, unknown>)) {
      expect(forms(en as Record<string, unknown>, base)).toEqual(['one', 'other']);
    }
    for (const base of pluralBases(ar as Record<string, unknown>)) {
      expect(forms(ar as Record<string, unknown>, base)).toEqual(['few', 'many', 'one', 'other', 'two', 'zero']);
    }
    expect(pluralBases(ar as Record<string, unknown>).sort()).toEqual(pluralBases(en as Record<string, unknown>).sort());
  });

  it('every plural key renders for 0, 1, 2, 3, 11 and 100 in Arabic with the right CLDR form', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ resources: { ar: arAll }, lng: 'ar', ns: Object.keys(arAll), interpolation: { escapeValue: false } });
    const rules = new Intl.PluralRules('ar');
    const bases = Object.entries(arAll).flatMap(([ns, cat]) => pluralBases(cat as Record<string, unknown>).map((b) => `${ns}:${b}`));
    expect(bases.length).toBeGreaterThan(0);
    for (const key of bases) {
      for (const count of [0, 1, 2, 3, 11, 100]) {
        const form = rules.select(count);
        const template = i18n.t(`${key}_${form}`);
        // Every placeholder gets the count, so the selected form is the only thing that can differ.
        const vars = Object.fromEntries([...template.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => [name, String(count)]));
        const rendered = i18n.t(key, { ...vars, count });
        expect(rendered, `${key} with ${count}`).toBe(template.replace(/\{\{(\w+)\}\}/g, String(count)));
        if (/\{\{count\}\}/.test(template)) expect(rendered, `${key} with ${count}`).toContain(String(count));
        expect(rendered).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
      }
    }
  });

  it('checklist 06: count strings are plurals', () => {
    const plural = (cat: Record<string, unknown>, base: string) => pluralBases(cat).includes(base);
    expect(plural(enLanding, 'pricing.upToProjects')).toBe(true);
    expect(plural(enBilling, 'summary.seatUsage')).toBe(true);
    expect(plural(enBilling, 'downgrade.seatOver')).toBe(true);
    expect(plural(enCommon, 'nav.pendingCount')).toBe(true);
    expect(plural(enReports, 'tooLarge')).toBe(true);
    expect(plural(enAssets, 'assign.insufficient')).toBe(true);
    expect(plural(enBilling, 'downgrade.projectsCount')).toBe(true);
    expect(plural(enAuth, 'verifyEmail.done')).toBe(true);
    expect(plural(enAuth, 'verifyBanner.available')).toBe(true);
    expect(plural(enAuth, 'verifyBanner.availableNoDate')).toBe(true);
    expect(plural(enAuth, 'verifyBanner.readOnly')).toBe(true);
    expect(plural(enCommon, 'dashboard.moversCaption')).toBe(true);
  });

  it('the trial-days and mover-days strings take the Arabic form for 1, 2, 3, 11, 12, 30 and 90 days', async () => {
    // A4: billing:override can grant trials up to 90 days, so every count must read as correct Arabic.
    const i18n = i18next.createInstance();
    await i18n.init({ resources: { ar: arAll }, lng: 'ar', ns: Object.keys(arAll), interpolation: { escapeValue: false } });
    const phrase: Record<number, string> = {
      1: 'لمدة يوم واحد.', 2: 'لمدة يومين.', 3: 'لمدة 3 أيام.', 11: 'لمدة 11 يومًا.', 12: 'لمدة 12 يومًا.', 30: 'لمدة 30 يومًا.', 90: 'لمدة 90 يومًا.',
    };
    for (const [n, tail] of Object.entries(phrase)) {
      const count = Number(n);
      expect(i18n.t('auth:verifyEmail.done', { count, days: count }), `done ${n}`).toMatch(new RegExp(`${tail.replace('.', '\\.')}$`));
      expect(i18n.t('auth:verifyBanner.readOnly', { count, days: count }), `readOnly ${n}`).toContain(tail.replace('لمدة ', ''));
      expect(i18n.t('auth:verifyBanner.available', { count, days: count, date: 'D' }), `available ${n}`).toContain(tail.replace('.', ''));
      expect(i18n.t('auth:verifyBanner.availableNoDate', { count, days: count }), `noDate ${n}`).toContain(tail.replace('.', ''));
    }
    expect(i18n.t('common:dashboard.moversCaption', { count: 2, days: 2 })).toBe('المصروف خلال آخر يومين');
    expect(i18n.t('common:dashboard.moversCaption', { count: 7, days: 7 })).toBe('المصروف خلال آخر 7 أيام');
    expect(i18n.t('billing:downgrade.projectsCount', { count: 3, active: 3, max: 2 })).toContain('3 مشاريع');
    expect(i18n.t('billing:downgrade.projectsCount', { count: 12, active: 12, max: 2 })).toContain('12 مشروعًا');
  });

  it.each(pairs)('%s has no empty Arabic value at any depth', (_name, _en, ar) => {
    const empties = leaves(ar as Record<string, unknown>).filter(([, v]) => typeof v !== 'string' || v.trim() === '');
    expect(empties).toEqual([]);
  });

  it.each(pairs)('%s contains no Eastern Arabic digits in either language', (_name, en, ar) => {
    // HANDOVER section 12: digits stay Western (0-9). font-variant-numeric cannot
    // change a literal U+0660-0669 / U+06F0-06F9 character, so guard the source.
    const offenders = [...leaves(en as Record<string, unknown>), ...leaves(ar as Record<string, unknown>)]
      .filter(([, v]) => typeof v === 'string' && /[\u0660-\u0669\u06F0-\u06F9]/.test(v))
      .map(([k]) => k);
    expect(offenders).toEqual([]);
  });

  it('M10 gap 10: PASSWORD_BREACHED has its own text in both languages', () => {
    expect(ERROR_CODES.PASSWORD_BREACHED).toBe('PASSWORD_BREACHED');
    expect(enErrors.PASSWORD_BREACHED).toBe('This password has appeared in a known data breach. Choose a different one.');
    expect(arErrors.PASSWORD_BREACHED).toMatch(/[\u0600-\u06FF]/);
  });

  it('D-095: DISPOSABLE_EMAIL has its own text in both languages', () => {
    expect(ERROR_CODES.DISPOSABLE_EMAIL).toBe('DISPOSABLE_EMAIL');
    expect(enErrors.DISPOSABLE_EMAIL).toBe("Temporary email addresses can't be used. Enter an email you will keep.");
    expect(arErrors.DISPOSABLE_EMAIL).toBe('لا يمكن استخدام بريد إلكتروني مؤقت. أدخل بريداً دائماً.');
  });

  it('translates every API error code', () => {
    // A missing code would surface to the user as a raw SEAT_LIMIT string.
    const missing = Object.values(ERROR_CODES).filter((code) => !(code in enErrors));
    expect(missing).toEqual([]);
  });

  it.each(pairs)('%s Arabic has Arabic script in every value, not an English fallback', (_name, _en, ar) => {
    const latinOnly = leaves(ar as Record<string, unknown>)
      .filter(([, v]) => typeof v !== 'string' || !/[\u0600-\u06FF]/.test(v))
      .map(([k]) => k);
    // Brand/language names that are intentionally Latin (the language picker shows "English" as-is), and the
    // sync summary lines and the card cell label that are only placeholders and a colon ("{{label}}:"): no words to translate.
    const intended = ['language.en', 'sync.facts.heading', 'sync.facts.other', 'table.cellLabel'];
    expect(latinOnly.filter((k) => !intended.includes(k))).toEqual([]);
  });
});
