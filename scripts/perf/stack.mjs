// Shared by scripts/perf/lighthouse.mjs and scripts/perf/inp-trace.mjs (M12 Task 14). Run by hand, never in CI.
//
// Both measure the LOCAL stack only: the built web app on `vite preview` (http://localhost:5173) and the API on the
// TEST database (http://localhost:3000), started as playwright.config.ts starts them. They refuse any other origin
// and any API that does not report the test database, because they sign up a company and record movements.
import { fileURLToPath } from 'node:url';

export const WEB = 'http://localhost:5173';
export const API = 'http://localhost:3000';
export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const EVIDENCE = `${ROOT}out/evidence`;

/** Loads .env (as playwright.config.ts does) and checks TEST_DATABASE_URL is set. */
export function loadEnv() {
  try {
    process.loadEnvFile(`${ROOT}.env`);
  } catch {
    // a shell may already export everything
  }
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL must be set (the scripts seed the test database)');
}

/** Only localhost is measured. A production or staging URL is refused outright. */
export function assertLocal(url) {
  const { hostname } = new URL(url);
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    throw new Error(`${url} is not the local stack; these scripts never measure a deployed site`);
  }
}

/** The same rule as e2e/assert-test-database.ts: /health must name the test database. Unknown is refused. */
export async function assertTestDatabase() {
  assertLocal(API);
  assertLocal(WEB);
  const expected = decodeURIComponent(new URL(process.env.TEST_DATABASE_URL).pathname.replace(/^\//, ''));
  let body;
  try {
    body = await (await fetch(`${API}/health`)).json();
  } catch (cause) {
    throw new Error(`Cannot reach the API at ${API}. Start it on the test database first (see the script header).`, { cause });
  }
  if (body.database !== expected) {
    throw new Error(`The API at ${API} reports database "${body.database}", not "${expected}"; refusing to seed it`);
  }
  const web = await fetch(`${WEB}/login`).catch(() => null);
  if (!web?.ok) throw new Error(`Cannot reach vite preview at ${WEB}. Build and start it first (see the script header).`);
}

/** One seeded company (e2e/helpers/seed-screens.ts, Node's type stripping loads the .ts): MANAGEMENT founder,
 * stores manager, two projects, two items with receipts, issues, a plan line, a transfer, an asset. */
export async function seed(label) {
  const { seedScreens } = await import('../../e2e/helpers/seed-screens.ts');
  return seedScreens('en', label);
}

/** Signs in through the login form, as a user would, and waits for the given home heading. */
export async function signIn(page, who, homeHeading) {
  await page.goto(`${WEB}/login`);
  await page.locator('#identifier').fill(who.email);
  await page.locator('#password').fill(who.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: homeHeading }).waitFor({ timeout: 30_000 });
}
