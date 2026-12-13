import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { PageSkeleton } from './PageSkeleton';

describe('PageSkeleton', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });

  it('is a busy status that says "Loading" to a screen reader', async () => {
    await setLocale('en');
    render(<PageSkeleton />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent(/^Loading$/);
    expect(screen.getByText('Loading')).toHaveClass('sr-only');
  });

  it('says it in Arabic too', async () => {
    await setLocale('ar');
    render(<PageSkeleton />);
    expect(screen.getByRole('status')).toHaveTextContent(/^جارٍ التحميل$/);
  });

  it('pulses only when motion is allowed', async () => {
    await setLocale('en');
    const { container } = render(<PageSkeleton />);
    const classes = Array.from(container.querySelectorAll('[class]'), (el) => el.getAttribute('class') ?? '').join(' ');
    expect(classes).toContain('motion-safe:animate-pulse');
    expect(classes.split(/\s+/)).not.toContain('animate-pulse');
  });
});
