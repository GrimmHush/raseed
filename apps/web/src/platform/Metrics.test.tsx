import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_REASONS, platformMetricsSchema, type PlatformMetricsWeek } from '@raseed/shared';
import { initI18n, setLocale } from '../i18n';
import enPlatform from '../locales/en/platform.json';
import arPlatform from '../locales/ar/platform.json';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { PlatformApp } from './PlatformApp';
import { resetPlatformSession, setPlatformSession } from './platformClient';

const ADMIN = { id: '22222222-2222-4222-8222-222222222222', name: 'Op Admin' };
const reasons = (over: Partial<Record<string, number>> = {}) => ({
  TOO_EXPENSIVE: 0, MISSING_FEATURE: 0, TOO_HARD: 0, PROJECT_FINISHED: 0, SWITCHED_TOOL: 0, OTHER: 0, NONE: 0, ...over,
});

/** A week the rollup has not reached: cohort numbers only, every rollup number null. */
const empty = (weekStart: string): PlatformMetricsWeek => ({
  weekStart,
  signups: 0,
  activated: 0,
  activationPending: 0,
  activationRate: null,
  paid: 0,
  trialToPaidRate: null,
  medianHoursToFirstMovement: null,
  signupsBySource: { SEARCH: 0, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 0 },
  reportingCompanies: 0,
  activeCompanies: null,
  activeStorekeepers: null,
  movements: null,
  activeProjects: null,
  movementsPerActiveProject: null,
  movementsViaQueue: null,
  viaQueueShare: null,
  syncApplied: null,
  syncRejected: null,
  syncIssueRate: null,
  mrrKes: null,
  newMrrKes: null,
  expansionMrrKes: null,
  contractionMrrKes: null,
  churnedMrrKes: null,
  cancellations: null,
  cancelReasons: null,
  refundedKes: null,
});

const full = (weekStart: string, over: Partial<PlatformMetricsWeek> = {}): PlatformMetricsWeek => ({
  ...empty(weekStart),
  signups: 4,
  activated: 1,
  activationRate: 0.25,
  paid: 2,
  trialToPaidRate: 0.5,
  medianHoursToFirstMovement: 5.5,
  reportingCompanies: 7,
  activeCompanies: 5,
  activeStorekeepers: 12,
  movements: 1_234,
  activeProjects: 9,
  movementsPerActiveProject: 137.1,
  movementsViaQueue: 300,
  viaQueueShare: 0.243,
  syncApplied: 120,
  syncRejected: 4,
  syncIssueRate: 0.032,
  mrrKes: 45_500,
  newMrrKes: 3_000,
  expansionMrrKes: 500,
  contractionMrrKes: 0,
  churnedMrrKes: 4_000,
  cancellations: 3,
  cancelReasons: reasons({ TOO_EXPENSIVE: 1, NONE: 1 }),
  refundedKes: 0,
  ...over,
});

// Twelve Mondays, oldest first: ten the rollup never reached, then last week and this one.
const MONDAYS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 8, 28 + 7 * i)).toISOString().slice(0, 10));
const body = platformMetricsSchema.parse({
  generatedAt: '2026-12-17T09:00:00.000Z',
  weeks: [
    ...MONDAYS.slice(0, 10).map(empty),
    full(MONDAYS[10]!, { signupsBySource: { SEARCH: 2, SOCIAL: 0, REFERRAL: 1, SALES: 0, OTHER: 0, UNKNOWN: 1 } }),
    full(MONDAYS[11]!, { signupsBySource: { SEARCH: 1, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 0 }, mrrKes: 46_000, cancelReasons: reasons({ TOO_EXPENSIVE: 2, SWITCHED_TOOL: 1 }), cancellations: 3 }),
  ],
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/platform/*" element={<PlatformApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('platform metrics page (M18 Task 8, D-172)', () => {
  beforeEach(async () => {
    resetPlatformSession();
    await initI18n();
    await setLocale('en');
    setPlatformSession('platform-token', { id: ADMIN.id, email: 'op@raseed.test', name: ADMIN.name });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks for 12 weeks; shows the last full week as KPIs and every week newest first, a dash where nothing was counted', async () => {
    const api = stubApi({ '/platform/metrics?weeks=12': reply(200, body) });
    renderAt('/platform/metrics');
    expect(await screen.findByRole('heading', { level: 1, name: 'Metrics' })).toBeInTheDocument();
    expect(callsTo(api, '/platform/metrics?weeks=12')).toHaveLength(1);

    // KPIs: last week's (MONDAYS[10]), not the week in progress.
    const kpis = screen.getByRole('heading', { level: 2, name: `Last full week, from ${MONDAYS[10]}` }).closest('section')!;
    expect(within(kpis).getByText('KES 45,500')).toBeInTheDocument();
    expect(within(kpis).getByText('24.3%')).toBeInTheDocument();

    // Growth, use and money are three views of one table.
    const weekRows = () => within(screen.getByRole('table', { name: 'Week by week' })).getAllByRole('row').slice(1);
    let rows = weekRows();
    expect(rows).toHaveLength(12);
    // Newest first: the week in progress on top.
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent(MONDAYS[11]!);
    expect(rows[1]).toHaveTextContent('5.5');
    expect(rows[1]).toHaveTextContent('25%');
    await userEvent.click(screen.getByRole('radio', { name: 'Money' }));
    expect(weekRows()[0]).toHaveTextContent('KES 46,000');
    expect(weekRows()[11]).not.toHaveTextContent('KES 0');
    await userEvent.click(screen.getByRole('radio', { name: 'Use' }));
    rows = weekRows();
    expect(rows[1]).toHaveTextContent('1,234');
    expect(rows[1]).toHaveTextContent('137.1');
    expect(rows[1]).toHaveTextContent('3.2%');
    // A week the rollup never reached: a dash, never 0, in every rollup column.
    const oldest = rows[11]!;
    expect(within(oldest).getByRole('rowheader')).toHaveTextContent(MONDAYS[0]!);
    expect(within(oldest).getAllByText('—').length).toBeGreaterThanOrEqual(5);
    // Each dash is hidden from screen readers and read as words instead.
    const dashCell = within(oldest).getAllByText('—')[0]!;
    expect(dashCell).toHaveAttribute('aria-hidden', 'true');
    expect(dashCell.nextElementSibling).toHaveTextContent('Not counted');
    expect(dashCell.nextElementSibling).toHaveClass('sr-only');
  });

  it('sums the cancel reasons over the weeks, every reason listed', async () => {
    stubApi({ '/platform/metrics?weeks=12': reply(200, body) });
    renderAt('/platform/metrics');
    const table = await screen.findByRole('region', { name: 'Why companies cancelled' });
    const rows = within(table).getAllByRole('term');
    expect(rows).toHaveLength(CANCEL_REASONS.length + 1);
    const count = (label: string) => rows.find((r) => r.textContent === label)!.nextElementSibling!.textContent;
    expect(count('Too expensive')).toBe('3');
    expect(count('Switched to another tool')).toBe('1');
    expect(count('No reason given')).toBe('1');
    expect(count('Other')).toBe('0');
  });

  it('the signups-by-source list shows one row per source with its 12-week total', async () => {
    stubApi({ '/platform/metrics?weeks=12': reply(200, body) });
    renderAt('/platform/metrics');
    const table = await screen.findByRole('region', { name: 'Signups by source' });
    const rows = within(table).getAllByRole('term');
    expect(rows).toHaveLength(6);
    const count = (label: string) => rows.find((r) => r.textContent === label)!.nextElementSibling!.textContent;
    expect(count('Search engine')).toBe('3');
    expect(count('Friend or colleague')).toBe('1');
    expect(count('Not given')).toBe('1');
    expect(count('Sales contact')).toBe('0');
  });

  it('renders against an API that has not got the M26 keys yet (the web released first): no throw, zero sources, a dash for the sync rate', async () => {
    const old = body.weeks.map((w) => {
      const { signupsBySource: _s, syncApplied: _a, syncRejected: _r, syncIssueRate: _i, ...rest } = w;
      return rest;
    });
    stubApi({ '/platform/metrics?weeks=12': reply(200, { ...body, weeks: old }) });
    renderAt('/platform/metrics');
    const sources = await screen.findByRole('region', { name: 'Signups by source' });
    expect(within(sources).getAllByRole('definition').map((d) => d.textContent)).toEqual(['0', '0', '0', '0', '0', '0']);
    await userEvent.click(screen.getByRole('radio', { name: 'Use' }));
    const rows = within(screen.getByRole('table', { name: 'Week by week' })).getAllByRole('row').slice(1);
    expect(rows[1]).toHaveTextContent('1,234');
    expect(rows[1]).not.toHaveTextContent('3.2%');
  });

  it('writes Western digits in Arabic too', async () => {
    await setLocale('ar');
    stubApi({ '/platform/metrics?weeks=12': reply(200, body) });
    renderAt('/platform/metrics');
    await userEvent.click(await screen.findByRole('radio', { name: arPlatform.metrics.group.use }));
    const weeks = screen.getByRole('table', { name: arPlatform.metrics.weeksTitle });
    const text = weeks.textContent ?? '';
    expect(text).toContain('1,234');
    expect(text).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
    // The KPI row too: last week's MRR and share, Western digits.
    const kpis = screen.getByRole('heading', { level: 2, name: `${arPlatform.metrics.kpiTitle} ${MONDAYS[10]}` }).closest('section')!;
    const kpiText = kpis.querySelector('dl')!.textContent ?? '';
    expect(kpiText).toContain('45,500');
    expect(kpiText).toMatch(/24\.3/);
    expect(kpiText).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  });

  it('shows a dash, not 0, for every reason when no week in the range was counted', async () => {
    stubApi({ '/platform/metrics?weeks=12': reply(200, { ...body, weeks: MONDAYS.map(empty) }) });
    renderAt('/platform/metrics');
    const table = await screen.findByRole('region', { name: 'Why companies cancelled' });
    const cells = within(table).getAllByRole('definition');
    expect(cells).toHaveLength(CANCEL_REASONS.length + 1);
    for (const cell of cells) {
      expect(cell).toHaveTextContent('—');
      expect(cell).not.toHaveTextContent('0');
    }
  });

  it('is reached from the console header', async () => {
    stubApi({
      '/platform/companies': reply(200, { companies: [] }),
      '/platform/payment-events/unmatched': reply(200, { events: [] }),
      '/platform/metrics?weeks=12': reply(200, body),
    });
    renderAt('/platform');
    await userEvent.click(await screen.findByRole('link', { name: 'Metrics' }));
    expect(await screen.findByRole('table', { name: 'Week by week' })).toBeInTheDocument();
  });

  it('shows the error when the API refuses', async () => {
    stubApi({ '/platform/metrics?weeks=12': reply(500, { code: 'INTERNAL' }) });
    renderAt('/platform/metrics');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it.each([['en', enPlatform], ['ar', arPlatform]] as const)('%s labels every reason code and NONE', (_lang, platform) => {
    const labels = platform.metrics.reasons as Record<string, string>;
    expect(Object.keys(labels).sort()).toEqual([...CANCEL_REASONS, 'NONE'].sort());
    expect(Object.values(labels).every((label) => label.trim().length > 0)).toBe(true);
  });
});
