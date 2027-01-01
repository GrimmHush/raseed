import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ItemDetail } from '../api/queries';
import { initI18n, setLocale } from '../i18n';
import { ItemDetailsList, webAddress } from './ItemDetailsList';

const item = (over: Partial<ItemDetail> = {}) =>
  ({ dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, ...over }) as ItemDetail;

describe('ItemDetailsList (D-237)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('is absent when the item has none', () => {
    const { container } = render(<ItemDetailsList item={item()} locale="en" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows each detail the item has, and the picture as a link that opens elsewhere, never as an image', () => {
    render(<ItemDetailsList item={item({ dimensions: '60 × 60', pcsPerBox: 1200, m2PerBox: '1.44', notes: 'Matt', imageUrl: 'https://example.com/a.png' })} locale="en" />);
    expect(screen.getByText('60 × 60')).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(screen.getByText('1.44')).toBeInTheDocument();
    expect(screen.getByText('Matt')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open the picture' });
    expect(link).toHaveAttribute('href', 'https://example.com/a.png');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it.each(['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'not an address', ''])('never links to %j', (stored) => {
    expect(webAddress(stored)).toBeNull();
    render(<ItemDetailsList item={item({ notes: 'n', imageUrl: stored })} locale="en" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
