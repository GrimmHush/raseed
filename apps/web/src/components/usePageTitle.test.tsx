import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { usePageTitle } from './usePageTitle';

function Titled({ title }: { title: string | undefined }) {
  usePageTitle(title);
  return null;
}

describe('usePageTitle', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('sets "<title> | Raseed" for a title', () => {
    document.title = 'Before';
    render(<Titled title="Items" />);
    expect(document.title).toBe('Items | Raseed');
  });

  it('falls back to "Raseed" without a title', () => {
    document.title = 'Items | Raseed';
    render(<Titled title={undefined} />);
    expect(document.title).toBe('Raseed');
  });

  it('follows a title that changes', () => {
    const { rerender } = render(<Titled title="Transfers" />);
    rerender(<Titled title="Items" />);
    expect(document.title).toBe('Items | Raseed');
  });

  it('uses the Arabic app name in Arabic (R13), and follows a language switch', async () => {
    await setLocale('ar');
    const { rerender } = render(<Titled title="الأصناف" />);
    expect(document.title).toBe('الأصناف | رصيد');
    rerender(<Titled title={undefined} />);
    expect(document.title).toBe('رصيد');
    await act(async () => { await setLocale('en'); });
    expect(document.title).toBe('Raseed');
  });
});
