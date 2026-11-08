import { assertTestDatabase } from './assert-test-database.ts';

// Runs after the webServers are up, whether Playwright started them or reused
// ones already listening, so it covers both.
export default async function globalSetup(): Promise<void> {
  await assertTestDatabase('http://localhost:3000', process.env.TEST_DATABASE_URL!);
}
