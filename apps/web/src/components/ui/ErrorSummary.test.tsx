import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import ar from '../../locales/ar/common.json';
import { ErrorSummary } from './ErrorSummary';

beforeAll(async () => {
  await initI18n();
});

const ERRORS = [
  { fieldId: 'code', message: 'Code is required' },
  { fieldId: 'name', message: 'Name is required' },
];

describe('ErrorSummary', () => {
  it('renders nothing without errors', async () => {
    await act(() => setLocale('en'));
    const { container } = render(<ErrorSummary id="sum" errors={[]} focusKey={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each error as a link that focuses its field', async () => {
    await act(() => setLocale('en'));
    const hashBefore = window.location.hash;
    render(
      <>
        <ErrorSummary id="sum" errors={ERRORS} focusKey={0} />
        <input id="code" aria-label="Code" />
        <input id="name" aria-label="Name" />
      </>,
    );
    expect(screen.getByRole('heading', { name: 'Fix 2 problems before saving' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('link', { name: 'Name is required' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(window.location.hash).toBe(hashBefore);
  });

  it('uses the singular for one problem', async () => {
    await act(() => setLocale('en'));
    render(<ErrorSummary id="sum" errors={[ERRORS[0]!]} focusKey={0} />);
    expect(screen.getByRole('heading', { name: 'Fix 1 problem before saving' })).toBeInTheDocument();
  });

  it('takes focus when focusKey changes', async () => {
    await act(() => setLocale('en'));
    const { rerender } = render(<ErrorSummary id="sum" errors={ERRORS} focusKey={0} />);
    const summary = document.getElementById('sum')!;
    expect(document.activeElement).not.toBe(summary);
    rerender(<ErrorSummary id="sum" errors={ERRORS} focusKey={1} />);
    expect(document.activeElement).toBe(summary);
    expect(summary).toHaveAttribute('aria-labelledby', 'sum-title');
  });

  it('does not steal focus when errors reappear without a submit', async () => {
    await act(() => setLocale('en'));
    const { rerender } = render(
      <>
        <ErrorSummary id="sum" errors={ERRORS} focusKey={1} />
        <input id="code" aria-label="Code" />
      </>,
    );
    rerender(<><ErrorSummary id="sum" errors={[]} focusKey={1} /><input id="code" aria-label="Code" /></>);
    const input = screen.getByLabelText('Code');
    input.focus();
    rerender(<><ErrorSummary id="sum" errors={ERRORS} focusKey={1} /><input id="code" aria-label="Code" /></>);
    expect(document.activeElement).toBe(input);
  });

  it('uses the Arabic plural for two problems', async () => {
    await act(() => setLocale('ar'));
    render(<ErrorSummary id="sum" errors={ERRORS} focusKey={0} />);
    expect(screen.getByRole('heading', { name: ar.form.errorSummary_two })).toBeInTheDocument();
    await act(() => setLocale('en'));
  });
});
