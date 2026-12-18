import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import i18next from 'i18next';
import { pinProcessTimeZone } from '../../test/timeZone';
import { DateRangeFields, periodChipText, presetOf, presetRange } from './DateRangeFields';

vi.mock('../../auth/AuthProvider', () => ({ useCompanyTimeZone: () => 'Africa/Nairobi' }));

function fields(from: string, to: string, extra: { allowAll?: boolean; onChange?: ReturnType<typeof vi.fn> } = {}) {
  const onChange = extra.onChange ?? vi.fn();
  render(<DateRangeFields idPrefix="x" from={from} to={to} onChange={onChange} fromLabel="From" toLabel="To" allowAll={extra.allowAll} />);
  return onChange;
}

const preset = () => (screen.getByLabelText('Period') as HTMLSelectElement).value;

describe('DateRangeFields', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('derives the preset from the dates', () => {
    fields('2026-12-12', '2026-12-18');
    expect(preset()).toBe('last7');
  });

  it.each([
    ['2026-12-18T20:30:00Z', '2026-12-12', '2026-12-18'],
    ['2026-12-18T21:30:00Z', '2026-12-13', '2026-12-19'],
  ])('Last 7 days counts company days, not device days (%s)', async (now, from, to) => {
    vi.setSystemTime(new Date(now));
    const onChange = fields('', '');
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'last7');
    expect(onChange).toHaveBeenCalledWith({ from, to });
  });

  // Final review m2: the day is frozen at mount, as the screens freeze their default window.
  it('a re-render after the company midnight keeps the preset of the day it mounted', () => {
    vi.setSystemTime(new Date('2026-12-18T20:30:00Z')); // 23:30 in Nairobi, 18 December
    const props = { idPrefix: 'x', onChange: vi.fn(), fromLabel: 'From', toLabel: 'To' };
    const { rerender } = render(<DateRangeFields {...props} from="2026-11-19" to="2026-12-18" />);
    expect(preset()).toBe('last30');
    vi.setSystemTime(new Date('2026-12-18T21:30:00Z')); // 00:30 in Nairobi, 19 December
    rerender(<DateRangeFields {...props} from="2026-11-19" to="2026-12-18" />);
    expect(preset()).toBe('last30');
  });

  it('a screen can name the day the presets end on', async () => {
    const onChange = vi.fn();
    render(<DateRangeFields idPrefix="x" today="2026-12-10" from="2026-12-04" to="2026-12-10" onChange={onChange} fromLabel="From" toLabel="To" />);
    expect(preset()).toBe('last7');
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'last30');
    expect(onChange).toHaveBeenCalledWith({ from: '2026-11-11', to: '2026-12-10' });
  });

  it('This month starts on the 1st', () => {
    expect(presetRange('thisMonth', '2026-12-18')).toEqual({ from: '2026-12-01', to: '2026-12-18' });
    fields('2026-12-01', '2026-12-18');
    expect(preset()).toBe('thisMonth');
  });

  it('presets span 7, 30 and 90 days ending today', () => {
    expect(presetRange('last30', '2026-12-18')).toEqual({ from: '2026-11-19', to: '2026-12-18' });
    expect(presetRange('last90', '2026-12-18')).toEqual({ from: '2026-09-20', to: '2026-12-18' });
  });

  it('a preset writes both days in one change', async () => {
    const onChange = fields('2026-12-12', '2026-12-18');
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'last30');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ from: '2026-11-19', to: '2026-12-18' });
  });

  it('custom shows when the dates match no preset', () => {
    fields('2026-12-01', '2026-12-05');
    expect(preset()).toBe('custom');
    expect(screen.getByRole('option', { name: 'Custom' })).toBeInTheDocument();
  });

  it('no custom option while a preset matches', () => {
    fields('2026-12-12', '2026-12-18');
    expect(screen.queryByRole('option', { name: 'Custom' })).toBeNull();
  });

  it('All dates only when allowed', async () => {
    const { unmount } = render(<DateRangeFields idPrefix="y" from="" to="" onChange={vi.fn()} fromLabel="From" toLabel="To" />);
    expect(screen.queryByRole('option', { name: 'All dates' })).toBeNull();
    unmount();
    const onChange = fields('2026-12-12', '2026-12-18', { allowAll: true });
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'all');
    expect(onChange).toHaveBeenCalledWith({ from: '', to: '' });
    expect(presetOf('', '', '2026-12-18', true)).toBe('all');
    expect(presetOf('', '', '2026-12-18', false)).toBe('custom');
  });

  it('editing one date keeps the other', async () => {
    const onChange = fields('2026-12-12', '2026-12-18');
    await userEvent.clear(screen.getByLabelText('To'));
    expect(onChange).toHaveBeenLastCalledWith({ from: '2026-12-12', to: '' });
  });

  it('keeps the given labels and ids', () => {
    fields('2026-12-12', '2026-12-18');
    expect(screen.getByLabelText('From')).toHaveAttribute('id', 'x-from');
    expect(screen.getByLabelText('To')).toHaveAttribute('id', 'x-to');
    expect(screen.getByLabelText('Period')).toHaveAttribute('id', 'x-preset');
  });

  it("periodChipText words a period, or an open end, and says nothing for none", () => {
    const t = i18next.getFixedT('en', 'common');
    expect(periodChipText(t, '2026-12-01', '2026-12-18')).toBe('2026-12-01 to 2026-12-18');
    expect(periodChipText(t, '2026-12-01', '')).toBe('From 2026-12-01');
    expect(periodChipText(t, '', '2026-12-18')).toBe('Until 2026-12-18');
    expect(periodChipText(t, '', '')).toBeNull();
  });
});
