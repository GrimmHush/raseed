import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

describe('Dialog', () => {
  it('when open is a dialog named by its title, with children and footer', () => {
    render(<Dialog open onClose={() => {}} title="Confirm it" footer={<button type="button">Go</button>}>Are you sure?</Dialog>);
    const dialog = screen.getByRole('dialog', { name: 'Confirm it' });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveTextContent('Are you sure?');
    expect(screen.getByRole('button', { name: 'Go' })).toBeInTheDocument();
  });

  it('is not shown while closed', () => {
    render(<Dialog open={false} onClose={() => {}} title="Hidden">x</Dialog>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Escape (the cancel event) calls onClose', () => {
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} title="T">x</Dialog>);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closing it from the parent does not call onClose', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Dialog open onClose={onClose} title="T">x</Dialog>);
    rerender(<Dialog open={false} onClose={onClose} title="T">x</Dialog>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
