import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePageTitle } from './usePageTitle';

function Titled({ title }: { title: string | undefined }) {
  usePageTitle(title);
  return null;
}

describe('usePageTitle', () => {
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
    const { rerender } = render(<Titled title="Items" />);
    rerender(<Titled title="Transfers" />);
    expect(document.title).toBe('Transfers | Raseed');
  });
});
