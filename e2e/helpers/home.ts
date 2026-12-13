import type { Locator, Page } from '@playwright/test';
import arCommon from '../../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enCommon from '../../apps/web/src/locales/en/common.json' with { type: 'json' };
import arMovements from '../../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enMovements from '../../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arReports from '../../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import enReports from '../../apps/web/src/locales/en/reports.json' with { type: 'json' };

const HOMES = {
  ar: [arCommon.dashboard.title, arMovements.entry.title, arReports.title],
  en: [enCommon.dashboard.title, enMovements.entry.title, enReports.title],
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * D-100: the h1 of whichever home a signed-in user lands on, for a helper that signs in any role. A storekeeper lands
 * on Record, an accountant on Reports, management and the stores manager on the dashboard. A step that knows the role
 * asserts that role's own heading instead.
 */
export function homeHeading(page: Page, lang: 'ar' | 'en' = 'ar'): Locator {
  return page.getByRole('heading', { level: 1, name: new RegExp(`^(${HOMES[lang].map(escape).join('|')})$`) });
}
