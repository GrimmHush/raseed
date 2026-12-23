import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BillingPlan } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePublicPlans } from '../../api/publicPlans';
import { initI18n, setLocale } from '../../i18n';
import { reply, stubApi } from '../../test/stubApi';
import { LandingPricing } from './LandingPricing';

const SEED: BillingPlan[] = [
  { id: 'BASIC', monthlyPriceKes: 10000, annualPriceKes: 100000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
  { id: 'PROFESSIONAL', monthlyPriceKes: 18000, annualPriceKes: 180000, maxProjects: 3, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 140, annualPriceUsd: 1400, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
  { id: 'ENTERPRISE', monthlyPriceKes: 30000, annualPriceKes: 300000, maxProjects: 5, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 230, annualPriceUsd: 2300, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
];

function PricingWithPlans() {
  const { plans, failed } = usePublicPlans();
  return <LandingPricing plans={plans} failed={failed} />;
}
const renderPricing = () => render(<MemoryRouter><PricingWithPlans /></MemoryRouter>);
const stubPlans = (plans: BillingPlan[]) => stubApi({ '/public/plans': reply(200, { plans }) });

describe('LandingPricing', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("shows each plan's USD monthly price with the local-currency line, and no KES", async () => {
    stubPlans(SEED);
    const { container } = renderPricing();
    expect(await screen.findByText('$75')).toBeInTheDocument();
    expect(screen.getByText('$140')).toBeInTheDocument();
    expect(screen.getByText('$230')).toBeInTheDocument();
    expect(screen.getAllByText('billed in US dollars')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    expect(screen.getByText('Popular')).toBeInTheDocument();
    expect(screen.getByText('Extra user: $15 per month')).toBeInTheDocument();
    expect(screen.getByText('Extra project: $40 per month')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Start free trial' })).toHaveLength(3);
    expect(container.textContent).not.toMatch(/KES/);
  });

  it('switches to annual USD prices', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('$75');
    await userEvent.click(screen.getByRole('radio', { name: 'Annual' }));
    expect(screen.getByText('$750')).toBeInTheDocument();
    expect(screen.getByText('$1,400')).toBeInTheDocument();
    expect(screen.getByText('$2,300')).toBeInTheDocument();
    expect(screen.queryByText('$75')).not.toBeInTheDocument();
  });

  it('arrow keys switch monthly and annual', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('$75');
    const user = userEvent.setup();
    expect(screen.getByRole('radiogroup', { name: 'Billing period' })).toBeInTheDocument();
    screen.getByRole('radio', { name: 'Monthly' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Annual' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Annual' })).toHaveFocus();
    expect(screen.getByText('$750')).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    expect(screen.getByText('$75')).toBeInTheDocument();
  });

  it('Home and End jump to the ends', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('$75');
    const user = userEvent.setup();
    screen.getByRole('radio', { name: 'Monthly' }).focus();
    await user.keyboard('{End}');
    expect(screen.getByRole('radio', { name: 'Annual' })).toBeChecked();
    await user.keyboard('{Home}');
    expect(screen.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Monthly' })).toHaveFocus();
  });

  it('claims two months free only when it is true', async () => {
    stubPlans(SEED);
    const first = renderPricing();
    expect(await screen.findByText('Pay annually and get 2 months free.')).toBeInTheDocument();
    first.unmount();
    stubPlans(SEED.map((p) => (p.id === 'ENTERPRISE' ? { ...p, annualPriceKes: 330000 } : p)));
    renderPricing();
    await screen.findByText('$230');
    expect(screen.queryByText('Pay annually and get 2 months free.')).not.toBeInTheDocument();
  });

  it('claims two months free only when USD holds too, even with KES consistent', async () => {
    stubPlans(SEED.map((p) => (p.id === 'ENTERPRISE' ? { ...p, annualPriceUsd: 2500 } : p)));
    renderPricing();
    await screen.findByText('$230');
    expect(screen.queryByText('Pay annually and get 2 months free.')).not.toBeInTheDocument();
  });

  it('shows the project limit of every plan, Enterprise included', async () => {
    stubPlans(SEED);
    renderPricing();
    await screen.findByText('$230');
    expect(screen.getByText('Up to 5 projects')).toBeInTheDocument();
    expect(screen.getByText('1 project')).toBeInTheDocument();
    expect(screen.getByText('Up to 3 projects')).toBeInTheDocument();
    expect(screen.getAllByText('3 users per project')).toHaveLength(3);
  });

  it('omits the extra-user line when seat prices differ', async () => {
    stubPlans(SEED.map((p) => (p.id === 'BASIC' ? { ...p, extraSeatPriceUsd: 20 } : p)));
    renderPricing();
    await screen.findByText('$75');
    expect(screen.queryByText(/Extra user:/)).not.toBeInTheDocument();
    expect(screen.getByText('Extra project: $40 per month')).toBeInTheDocument();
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

  it('O3: states the VAT position under the prices, also when the price list fails', async () => {
    stubPlans(SEED);
    const first = renderPricing();
    await screen.findByText('$75');
    expect(screen.getByText('Prices exclude VAT and other sales taxes. Tax is added at checkout where it applies.')).toBeInTheDocument();
    first.unmount();
    stubApi({ '/public/plans': reply(500, { code: 'INTERNAL' }) });
    renderPricing();
    await screen.findByText('See current prices after you sign up.');
    expect(screen.getByText('Prices exclude VAT and other sales taxes. Tax is added at checkout where it applies.')).toBeInTheDocument();
  });

  it('O3: the VAT line in Arabic', async () => {
    await setLocale('ar');
    stubPlans(SEED);
    renderPricing();
    expect(await screen.findByText('الأسعار لا تشمل ضريبة القيمة المضافة ولا ضرائب المبيعات الأخرى. تُضاف الضريبة عند الدفع حيثما تنطبق.')).toBeInTheDocument();
  });

  it('uses Western digits in Arabic', async () => {
    await setLocale('ar');
    stubPlans(SEED);
    const { container } = renderPricing();
    await vi.waitFor(() => expect(container.textContent).toContain('75 دولارًا'));
    expect(container.textContent).not.toMatch(/[٠-٩۰-۹]/);
  });
});
