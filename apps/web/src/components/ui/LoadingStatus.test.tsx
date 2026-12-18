import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { LoadingStatus } from './LoadingStatus';

describe('LoadingStatus', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });

  it('shows a skeleton and says Loading once', async () => {
    await setLocale('en');
    render(<LoadingStatus />);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading$/);
    const skeleton = screen.getByTestId('table-skeleton');
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(skeleton.querySelectorAll('[data-skeleton-row]')).toHaveLength(5);
  });

  it('draws as many rows as asked', async () => {
    await setLocale('en');
    render(<LoadingStatus rows={3} />);
    expect(screen.getByTestId('table-skeleton').querySelectorAll('[data-skeleton-row]')).toHaveLength(3);
  });

  it('pulses only when motion is allowed', async () => {
    await setLocale('en');
    render(<LoadingStatus />);
    const classes = screen.getByTestId('table-skeleton').getAttribute('class') ?? '';
    expect(classes).toContain('motion-safe:animate-pulse');
    expect(classes.split(/\s+/)).not.toContain('animate-pulse');
  });

  it('says it in Arabic too', async () => {
    await setLocale('ar');
    render(<LoadingStatus />);
    expect(screen.getByRole('status')).toHaveTextContent(/^جارٍ التحميل$/);
  });
});
