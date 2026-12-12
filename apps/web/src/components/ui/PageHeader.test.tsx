import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { PageHeader } from './PageHeader';

describe('PageHeader', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('renders the title as the level 1 heading, with subtitle and actions', () => {
    render(<PageHeader title="Items" subtitle="All stock" actions={<button type="button">Add</button>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Items' })).toBeInTheDocument();
    expect(screen.getByText('All stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('sets the document title from a string title', () => {
    document.title = 'Before';
    render(<PageHeader title="Items" />);
    expect(document.title).toBe('Items | Raseed');
  });

  it('prefers docTitle, and falls back to Raseed for a title that is not a string', () => {
    const { rerender } = render(<PageHeader title={<bdi>Cement</bdi>} docTitle="Cement" />);
    expect(document.title).toBe('Cement | Raseed');
    rerender(<PageHeader title={<bdi>Cement</bdi>} />);
    expect(document.title).toBe('Raseed');
  });

  it('names the tab with the Arabic app name in Arabic (R13)', async () => {
    await setLocale('ar');
    document.title = 'Before';
    render(<PageHeader title="الأصناف" />);
    expect(document.title).toBe('الأصناف | رصيد');
  });
});
