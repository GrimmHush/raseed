import { expect, request, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { withoutTour } from './fixtures.ts';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arImports from '../apps/web/src/locales/ar/imports.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enImports from '../apps/web/src/locales/en/imports.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';

// Captures the import guide's twelve screenshots (HANDOVER section 10): apps/web/public/guide/{en,ar}/step-{1..6}.png.
// Run with `pnpm guide:screenshots` (playwright.guide.config.ts), which builds and previews the app
// against the test API and database exactly as the browser suite does, at a fixed 1280x800 frame.
//
// Per language it signs up a company, opens one project, adds a stores manager in that language and
// two items, then walks the import centre with a real MOVEMENTS workbook: the template downloaded from
// the API with four rows added (text, number and Date cells), one of them dated 21/8//26, the shape
// HANDOVER section 10 quotes from the pilot's data, so step 5 shows a real AMBIGUOUS_DATE error, and an
// issue before any receipt, so steps 5 and 6 show a real negative balance warning and its acknowledgement.
//
// Step 3 has no screen in the app (the user fills the file in Excel), so it is the same workbook drawn
// as a sheet in the browser: its real header row, example row and the rows this script added.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const OUT = `${import.meta.dirname}/../apps/web/public/guide`;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Lang = 'en' | 'ar';
interface Credentials { email: string; password: string }

const COPY = {
  en: {
    auth: enAuth, common: enCommon, imports: enImports,
    company: 'Coastline Builders', project: 'Marina Heights', manager: 'Amina Yusuf',
    category: { nameEn: 'Building materials', nameAr: 'مواد البناء' },
    file: 'marina-heights-movements.xlsx', supplier: 'Bamburi Supplies',
    types: { receipt: 'RECEIPT', issue: 'ISSUE' },
  },
  ar: {
    auth: arAuth, common: arCommon, imports: arImports,
    company: 'شركة الساحل للمقاولات', project: 'أبراج المارينا', manager: 'أمينة يوسف',
    category: { nameEn: 'Building materials', nameAr: 'مواد البناء' },
    file: 'حركات-أبراج-المارينا.xlsx', supplier: 'مؤسسة النور التجارية',
    // D-041: a type may be written as its Arabic name.
    types: { receipt: 'استلام', issue: 'صرف' },
  },
} as const;

const ITEMS = [
  { code: 'CEM-050', nameEn: 'Portland cement 50kg', nameAr: 'أسمنت بورتلاندي 50 كجم', unit: 'bag' },
  { code: 'RBR-012', nameEn: 'Rebar 12mm', nameAr: 'حديد تسليح 12 مم', unit: 'pc' },
];

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

async function bearer(api: APIRequestContext, who: Credentials, deviceId: string): Promise<{ authorization: string }> {
  const login = await json<{ accessToken: string }>(
    await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId } }),
    200,
  );
  return { authorization: `Bearer ${login.accessToken}` };
}

/** A UTC calendar day `n` days before today, as a Date (for a Date cell) and as day-first text. */
function daysAgo(n: number): { date: Date; text: string } {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - n));
  return { date, text: `${date.getUTCDate()}/${date.getUTCMonth() + 1}/${date.getUTCFullYear()}` };
}

/** The company, its project and items, a stores manager in `lang`, and the two workbooks (with the bad row, and fixed). */
async function seed(lang: Lang): Promise<{ manager: Credentials; bad: Buffer; fixed: Buffer }> {
  const copy = COPY[lang];
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founder = { email: `guide-${stamp}-${lang}-founder@example.com`, password: PASSWORD };
    await json(
      await api.post('/auth/signup', { data: { companyName: copy.company, name: 'Guide Founder', email: founder.email, password: PASSWORD, locale: lang } }),
      201,
    );
    let auth = await bearer(api, founder, `guide-founder-${stamp}`);
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: auth, data: { name: copy.project } }), 201)).id;
    auth = await bearer(api, founder, `guide-founder-${stamp}`);
    const managerEmail = `guide-${stamp}-${lang}-stores@example.com`;
    const created = await json<{ temporaryPassword: string }>(
      await api.post('/users', { headers: auth, data: { name: copy.manager, email: managerEmail, role: 'STORES_MANAGER', homeProjectId: projectId, locale: lang } }),
      201,
    );
    // M8: the temporary password must change before the API admits anything else (and before the screenshots).
    const manager = { email: managerEmail, password: await settleTemporaryPassword(api, managerEmail, created.temporaryPassword, `guide-settle-${stamp}`) };

    const sm = await bearer(api, manager, `guide-seed-${stamp}`);
    const category = await json<{ id: string }>(await api.post('/catalog/categories', { headers: sm, data: copy.category }), 201);
    for (const item of ITEMS) {
      await json(await api.post('/catalog/items', { headers: sm, data: { ...item, categoryId: category.id } }), 201);
    }

    // The real template, as the Download template button gets it.
    const template = await api.get('/imports/templates/MOVEMENTS.xlsx', { headers: sm });
    expect(template.status()).toBe(200);
    const bytes = await template.body();
    const workbook = async (badDate: boolean) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
      const ws = wb.getWorksheet('data')!;
      const headers = (ws.getRow(1).values as unknown[]).map((v) => String(v ?? ''));
      // Columns found by the English half of the bilingual header ("التاريخ / Date *"), not by position.
      const col = (label: string) => {
        const at = headers.findIndex((h) => new RegExp(` / ${label}( \\*)?$`).test(h));
        expect(at, label).toBeGreaterThan(0);
        return at;
      };
      const rows: [Date | string, string, string, number | string, number | null, string, string][] = [
        [daysAgo(12).text, copy.types.receipt, 'CEM-050', 200, 12.5, copy.supplier, 'DN-1042'],
        [daysAgo(10).date, copy.types.issue, 'CEM-050', '45', null, '', ''],
        [daysAgo(9).text, copy.types.issue, 'RBR-012', 30, null, '', ''],
        [badDate ? '21/8//26' : daysAgo(7).text, copy.types.receipt, 'RBR-012', 120, 9.75, copy.supplier, 'DN-1051'],
      ];
      rows.forEach(([date, type, code, qty, price, supplier, doc], i) => {
        const row = ws.getRow(3 + i);
        row.getCell(col('Date')).value = date;
        row.getCell(col('Type')).value = type;
        row.getCell(col('Item code')).value = code;
        row.getCell(col('Quantity')).value = qty;
        if (price !== null) row.getCell(col('Unit price')).value = price;
        if (supplier) row.getCell(col('Supplier')).value = supplier;
        if (doc) row.getCell(col('Document number')).value = doc;
        row.commit();
      });
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    return { manager, bad: await workbook(true), fixed: await workbook(false) };
  } finally {
    await api.dispose();
  }
}

/** The workbook's first sheet as a plain HTML spreadsheet, right-to-left when the sheet is. */
async function sheetHtml(buffer: Buffer, lang: Lang, fileName: string): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.getWorksheet('data')!;
  const width = ws.getRow(1).cellCount;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const show = (v: ExcelJS.CellValue): string => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return `${v.getUTCDate()}/${v.getUTCMonth() + 1}/${v.getUTCFullYear()}`;
    const text = String(v);
    // Digits and Latin text keep their own order inside a right-to-left sheet (21/8//26 stays 21/8//26).
    return /[؀-ۿ]/.test(text) ? esc(text) : `<bdi dir="ltr">${esc(text)}</bdi>`;
  };
  const letters = Array.from({ length: width }, (_, i) => String.fromCharCode(65 + i));
  const body: string[] = [];
  for (let r = 1; r <= Math.max(ws.rowCount, 22); r++) {
    const row = ws.getRow(r);
    const cls = r === 1 ? 'head' : r === 2 ? 'example' : '';
    const cells = letters.map((_, c) => {
      const v = row.getCell(c + 1).value;
      const numeric = typeof v === 'number' || v instanceof Date;
      return `<td class="${numeric ? 'num' : ''}">${show(v)}</td>`;
    });
    body.push(`<tr class="${cls}"><th>${r}</th>${cells.join('')}</tr>`);
  }
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><style>
    body { margin: 0; font: 13px system-ui, "Segoe UI", Tahoma, sans-serif; background: #f8fafc; color: #0f172a; }
    .bar { background: #107c41; color: #fff; padding: 10px 16px; font-weight: 600; }
    .tab { display: inline-block; margin: 0 16px; padding: 6px 14px; background: #fff; border: 1px solid #cbd5e1; border-top: 0; font-weight: 600; }
    .wrap { overflow: hidden; background: #fff; border-bottom: 1px solid #cbd5e1; }
    table { border-collapse: collapse; white-space: nowrap; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: start; }
    thead th, tbody th { background: #f1f5f9; color: #475569; font-weight: 500; text-align: center; }
    tr.head td { font-weight: 700; background: #f8fafc; }
    tr.example td { color: #808080; font-style: italic; }
    td.num { text-align: end; }
  </style></head><body>
    <div class="bar">${esc(fileName)}</div>
    <div class="wrap"><table><thead><tr><th></th>${letters.map((l) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>
    <div class="tab">data</div>
  </body></html>`;
}

async function signIn(page: Page, lang: Lang, who: Credentials): Promise<void> {
  const copy = COPY[lang];
  await withoutTour(page.context());
  await page.goto('/login');
  // The login screen speaks the browser's stored choice (the config pins it per project: English or Arabic), whichever language is next.
  const auth = (await page.locator('html').getAttribute('lang')) === 'en' ? enAuth : arAuth;
  await page.getByLabel(auth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(auth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: auth.login.submit }).click();
  // The session's stored locale then decides the language.
  await expect(page.getByRole('heading', { name: copy.common.dashboard.title, level: 1 })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}

/** Outlines one element so the reader's eye lands on it; the previous outline is removed. */
async function highlight(page: Page, target: Locator | null): Promise<void> {
  await page.evaluate(() => document.querySelectorAll('[data-guide-mark]').forEach((el) => {
    el.removeAttribute('data-guide-mark');
    (el as HTMLElement).style.removeProperty('outline');
    (el as HTMLElement).style.removeProperty('outline-offset');
  }));
  if (!target) return;
  await target.evaluate((el) => {
    el.setAttribute('data-guide-mark', '');
    (el as HTMLElement).style.setProperty('outline', '3px solid #f59e0b');
    (el as HTMLElement).style.setProperty('outline-offset', '3px');
  });
}

async function shoot(page: Page, lang: Lang, step: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await mkdir(`${OUT}/${lang}`, { recursive: true });
  const path = `${OUT}/${lang}/step-${step}.png`;
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
}

// One project per language (playwright.guide.config.ts), so the browser's own controls, such as the
// file picker's button, speak the same language as the app.
test('import guide screenshots', async ({ page, browser }, testInfo) => {
  test.slow();
  const lang = testInfo.project.name as Lang;
  expect(['en', 'ar']).toContain(lang);
  const copy = COPY[lang];
  const im = copy.imports;
  const { manager, bad, fixed } = await seed(lang);

  await signIn(page, lang, manager);
  await page.goto('/imports');
  await expect(page.getByRole('heading', { name: im.title, level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: im.guideLink })).toBeVisible();

  // 1. Choose what to import: historical movements, for the project.
  const kind = page.getByLabel(im.kind, { exact: true });
  await kind.selectOption('MOVEMENTS');
  const project = page.getByLabel(im.project, { exact: true });
  await expect(project.locator('option', { hasText: copy.project })).toHaveCount(1);
  await project.selectOption({ label: copy.project });
  await highlight(page, page.locator('form .grid').first());
  await shoot(page, lang, 1);

  // 2. Download the template.
  await highlight(page, page.getByRole('button', { name: im.downloadTemplate }));
  await shoot(page, lang, 2);

  // 3. Fill it: the workbook this script filled, drawn as a sheet.
  const sheet = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await sheet.setContent(await sheetHtml(bad, lang, copy.file));
    await shoot(sheet, lang, 3);
  } finally {
    await sheet.close();
  }

  // 4. Upload: the file chosen, the Upload button ready.
  await highlight(page, null);
  const input = page.getByLabel(im.file, { exact: true });
  await input.setInputFiles({ name: copy.file, mimeType: XLSX, buffer: bad });
  const upload = page.getByRole('button', { name: im.upload, exact: true });
  await expect(upload).toBeEnabled();
  await highlight(page, upload);
  await shoot(page, lang, 4);

  // 5. The preview: one ambiguous date (error) and one negative balance (warning).
  await highlight(page, null);
  await upload.click();
  const preview = page.getByRole('heading', { name: im.preview.title.replace('{{file}}', copy.file) });
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('count-errors')).toHaveText('1');
  await expect(page.getByText(im.issues.AMBIGUOUS_DATE)).toBeVisible();
  await expect(page.getByText(im.issues.NEGATIVE_BALANCE)).toBeVisible();
  await preview.evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -16); });
  await highlight(page, page.getByRole('button', { name: im.preview.downloadIssues }));
  await shoot(page, lang, 5);

  // 6. The fixed file: no errors, the negative acknowledged, ready to confirm.
  await highlight(page, null);
  await input.setInputFiles({ name: copy.file, mimeType: XLSX, buffer: fixed });
  await upload.click();
  await expect(page.getByTestId('count-errors')).toHaveText('0');
  const accept = page.getByLabel(im.preview.acceptNegative);
  await accept.check();
  const confirm = page.getByRole('button', { name: im.preview.confirm, exact: true });
  await expect(confirm).toBeEnabled();
  await preview.evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -16); });
  await highlight(page, confirm);
  await shoot(page, lang, 6);

  // The confirm the picture shows does go through.
  await highlight(page, null);
  await confirm.click();
  await expect(page.getByText(im.preview.committed, { exact: true })).toBeVisible();

  // A retake that silently repeated another frame would read as a missing step.
  const digests = await Promise.all(
    [1, 2, 3, 4, 5, 6].map(async (n) => createHash('sha256').update(await readFile(`${OUT}/${lang}/step-${n}.png`)).digest('hex')),
  );
  expect(new Set(digests).size, 'the six screenshots differ from each other').toBe(6);
});
