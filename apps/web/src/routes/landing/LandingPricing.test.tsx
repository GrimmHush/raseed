import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BillingPlan } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { reply, stubApi } from '../../test/stubApi';
import { LandingPricing } from './LandingPricing';

const SEED: BillingPlan[] = [
  { id: 'BASIC', monthlyPriceKes: 10000, annualPriceKes: 100000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 0, annualPriceUsd: 0, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
  { id: 'PROFESSIONAL', monthlyPriceKes: 18000, annualPriceKes: 180000, maxProjects: 3, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 0, annualPriceUsd: 0, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
  { id: 'ENTERPRISE', monthlyPriceKes: 30000, annualPriceKes: 300000, maxProjects: 5, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 0, annualPriceUsd: 0, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
];

const renderPricing = () => render(<MemoryRouter><LandingPricing /></MemoryRouter>);
const stubPlans = (plans: BillingPlan[]) => stubApi({ '/public/plans': reply(200, { plans }) });

describe('LandingPricing', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("shows each plan's monthly price from the API", async () => {
    stubPlans(SEED);
    renderPricing();
    expect(await screen.findByText('KES 10,000')).toBeInTheDocument();
    expect(screen.getByText('KES 18,000')).toBeInTheDocument();
    expect(screen.getByText('KES 30,000')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    expect(screen.getByText('Popular')).toBeInTheDocument();
    expect(screen.getByText('Extra users: KES 2,000 per user per month')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Start free trial' })).toHaveLength(3);
  });

  it('switches to annual prices', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('KES 10,000');
    await userEvent.click(screen.getByRole('radio', { name: 'Annual' }));
    expect(screen.getByText('KES 100,000')).toBeInTheDocument();
    expect(screen.getByText('KES 300,000')).toBeInTheDocument();
    expect(screen.queryByText('KES 10,000')).not.toBeInTheDocument();
  });

  it('claims two months free only when it is true', async () => {
    stubPlans(SEED);
    const first = renderPricing();
    expect(await screen.findByText('Pay annually and get 2 months free.')).toBeInTheDocument();
    first.unmount();
    stubPlans(SEED.map((p) => (p.id === 'ENTERPRISE' ? { ...p, annualPriceKes: 330000 } : p)));
    renderPricing();
    await screen.findByText('KES 30,000');
    expect(screen.queryByText('Pay annually and get 2 months free.')).not.toBeInTheDocument();
  });

  it('shows the project limit of every plan, Enterprise included', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('KES 30,000');
    expect(screen.getByText('Up to 5 projects')).toBeInTheDocument();
    expect(screen.getByText('1 project')).toBeInTheDocument();
    expect(screen.getByText('Up to 3 projects')).toBeInTheDocument();
    expect(screen.getAllByText('3 users per project')).toHaveLength(3);
  });

  it('omits the extra-user line when seat prices differ', async () => {
    stubPlans(SEED.map((p) => (p.id === 'BASIC' ? { ...p, extraSeatPriceKes: 2500, extraProjectPriceKes: 5000, monthlyPriceUsd: 0, annualPriceUsd: 0, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 } : p)));
    renderPricing();
    await screen.findByText('KES 10,000');
    expect(screen.queryByText(/Extra users/)).not.toBeInTheDocument();
  });

  it('still renders when the price list fails', async () => {
    stubApi({ '/public/plans': reply(500, { code: 'INTERNAL' }) });
    renderPricing();
    expect(await screen.findByText('See current prices after you sign up.')).toBeInTheDocument();
    for (const name of ['Basic', 'Professional', 'Enterprise']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/KES/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Pricing' })).getAllByRole('link', { name: 'Start free trial' })).toHaveLength(3);
  });

  it('uses Western digits in Arabic', async () => {
    await setLocale('ar');
    stubPlans(SEED);
    const { container } = renderPricing();
    await vi.waitFor(() => expect(container.textContent).toContain('10,000'));
    expect(container.textContent).not.toMatch(/[٠-٩۰-۹]/);
  });
});
