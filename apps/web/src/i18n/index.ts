import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LOCALES, Locale, dirFor, type LocaleValue } from '@raseed/shared';

import enCommon from '../locales/en/common.json';
import enAuth from '../locales/en/auth.json';
import enErrors from '../locales/en/errors.json';
import enSettings from '../locales/en/settings.json';
import enCatalog from '../locales/en/catalog.json';
import enMovements from '../locales/en/movements.json';
import enTransfers from '../locales/en/transfers.json';
import enPlan from '../locales/en/plan.json';
import enAssets from '../locales/en/assets.json';
import enAlerts from '../locales/en/alerts.json';
import enReports from '../locales/en/reports.json';
import enImports from '../locales/en/imports.json';
import arImports from '../locales/ar/imports.json';
import enGuide from '../locales/en/guide.json';
import arGuide from '../locales/ar/guide.json';
import enOffline from '../locales/en/offline.json';
import enBilling from '../locales/en/billing.json';
import arBilling from '../locales/ar/billing.json';
import enLanding from '../locales/en/landing.json';
import arLanding from '../locales/ar/landing.json';
import enPlatform from '../locales/en/platform.json';
import arPlatform from '../locales/ar/platform.json';
import arOffline from '../locales/ar/offline.json';
import arReports from '../locales/ar/reports.json';
import arAlerts from '../locales/ar/alerts.json';
import arAssets from '../locales/ar/assets.json';
import arCommon from '../locales/ar/common.json';
import arAuth from '../locales/ar/auth.json';
import arErrors from '../locales/ar/errors.json';
import arSettings from '../locales/ar/settings.json';
import arCatalog from '../locales/ar/catalog.json';
import arMovements from '../locales/ar/movements.json';
import arTransfers from '../locales/ar/transfers.json';
import arPlan from '../locales/ar/plan.json';

/** Also read by the inline script in index.html; a test pins the two together. */
export const LOCALE_STORAGE_KEY = 'raseed.locale';
const STORAGE_KEY = LOCALE_STORAGE_KEY;

const resources = {
  en: { common: enCommon, auth: enAuth, errors: enErrors, settings: enSettings, catalog: enCatalog, movements: enMovements, transfers: enTransfers, plan: enPlan, assets: enAssets, alerts: enAlerts, reports: enReports, imports: enImports, guide: enGuide, offline: enOffline, billing: enBilling, platform: enPlatform, landing: enLanding },
  ar: { common: arCommon, auth: arAuth, errors: arErrors, settings: arSettings, catalog: arCatalog, movements: arMovements, transfers: arTransfers, plan: arPlan, assets: arAssets, alerts: arAlerts, reports: arReports, imports: arImports, guide: arGuide, offline: arOffline, billing: arBilling, platform: arPlatform, landing: arLanding },
} as const;

function isLocale(value: unknown): value is LocaleValue {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Stored choice wins; otherwise English (spec 2026-12-04). */
export function detectLocale(): LocaleValue {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Private mode or blocked storage: fall through to the default.
  }
  return Locale.EN;
}

export function applyDocumentDirection(locale: LocaleValue): void {
  const html = document.documentElement;
  html.lang = locale;
  html.dir = dirFor(locale);
}

export async function initI18n(): Promise<i18n> {
  const lng = detectLocale();
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      resources,
      lng,
      fallbackLng: Locale.EN,
      defaultNS: 'common',
      ns: ['common', 'auth', 'errors', 'settings', 'catalog', 'movements', 'transfers', 'plan', 'assets', 'alerts', 'reports', 'imports', 'guide', 'offline', 'billing', 'platform', 'landing'],
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18next.language !== lng) {
    await i18next.changeLanguage(lng);
  }
  applyDocumentDirection(lng);
  return i18next;
}

export async function setLocale(locale: LocaleValue): Promise<void> {
  await i18next.changeLanguage(locale);
  applyDocumentDirection(locale);
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Non-fatal: the user record is the durable store, localStorage is a cache.
  }
}
