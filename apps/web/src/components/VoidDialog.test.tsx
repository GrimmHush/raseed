import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { VoidDialog } from './VoidDialog';

const signedIn = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'S', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Co', defaultLocale: 'en' },
});

function open(handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({ '/auth/refresh': signedIn, ...handlers });
  const onVoided = vi.fn();
  const onClose = vi.fn();
  render(
    <AuthProvider>
      <VoidDialog movementId="m1" onClose={onClose} onVoided={onVoided} />
    </AuthProvider>,
  );
  return { mock, onVoided, onClose };
}

describe('VoidDialog', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is a native modal dialog that opens itself', () => {
    open();
    const dialog = screen.getByRole('dialog');
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
  });

  it('the void dialog will not submit an empty reason', async () => {
    const { mock, onVoided } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Void movement' }));
    expect(await screen.findByText('Give a reason of at least 3 characters.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: ' ab ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void movement' }));
    expect(screen.getByText('Give a reason of at least 3 characters.')).toBeInTheDocument();
    expect(callsTo(mock, '/movements/m1/void')).toHaveLength(0);
    expect(onVoided).not.toHaveBeenCalled();
  });

  it('posts the trimmed reason and reports success', async () => {
    const { mock, onVoided } = open({ '/movements/m1/void': reply(201, {}) });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: '  Entered twice ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void movement' }));
    await waitFor(() => expect(onVoided).toHaveBeenCalled());
    expect(bodyOf(callsTo(mock, '/movements/m1/void')[0])).toEqual({ reason: 'Entered twice' });
  });

  it('shows a refusal translated and stays open', async () => {
    const { onVoided } = open({ '/movements/m1/void': reply(409, { code: 'MOVEMENT_ALREADY_VOIDED' }) });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Entered twice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This movement is already voided. Reload the page to see it.');
    expect(onVoided).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveAttribute('open');
  });

  it('says the stock was used when it was, not to enter a smaller quantity (D-217)', async () => {
    open({ '/movements/m1/void': reply(409, { code: 'INSUFFICIENT_STOCK' }) });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Entered twice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some of this stock has already been used');
  });

  it('Cancel closes the dialog and tells the parent', () => {
    const { onClose } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open under StrictMode when close events arrive asynchronously, as in a browser', async () => {
    const original = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      setTimeout(() => this.dispatchEvent(new Event('close')), 0);
    };
    try {
      stubApi({ '/auth/refresh': signedIn });
      const onClose = vi.fn();
      render(
        <StrictMode>
          <AuthProvider>
            <VoidDialog movementId="m1" onClose={onClose} onVoided={vi.fn()} />
          </AuthProvider>
        </StrictMode>,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.getByRole('dialog')).toHaveAttribute('open');
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      HTMLDialogElement.prototype.close = original;
    }
  });
});
