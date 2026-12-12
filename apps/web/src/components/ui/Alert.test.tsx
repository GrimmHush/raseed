import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Alert } from './Alert';

describe('Alert', () => {
  it('danger and warning variants render an aria-hidden icon', () => {
    for (const tone of ['error', 'warning'] as const) {
      const { unmount } = render(<Alert tone={tone}>Something is wrong</Alert>);
      const alert = screen.getByRole('alert');
      const icon = alert.querySelector('svg');
      expect(icon, tone).not.toBeNull();
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(icon!.getAttribute('class')).toContain('lucide-triangle-alert');
      // The icon adds nothing to what is read out.
      expect(alert).toHaveTextContent(/^Something is wrong$/);
      unmount();
    }
  });

  it('the info variant renders the aria-hidden info icon', () => {
    render(<Alert tone="info">Note</Alert>);
    const icon = screen.getByRole('alert').querySelector('svg');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon!.getAttribute('class')).toContain('lucide-info');
  });
});
