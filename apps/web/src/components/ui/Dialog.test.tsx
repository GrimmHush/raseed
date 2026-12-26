import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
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

  it('re-opens after a native close while the parent still wants it open', async () => {
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} title="T">x</Dialog>);
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      dialog.removeAttribute('open'); // what a browser's second Escape does
      fireEvent(dialog, new Event('close'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toHaveAttribute('open');
  });

  it('stays closed after a native close when the parent closes it in onClose', async () => {
    function Parent() {
      const [open, setOpen] = useState(true);
      return <Dialog open={open} onClose={() => setOpen(false)} title="T">x</Dialog>;
    }
    render(<Parent />);
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      dialog.removeAttribute('open');
      fireEvent(dialog, new Event('close'));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('returns focus to the trigger when closed', async () => {
    function Parent() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="T" footer={<button type="button" onClick={() => setOpen(false)}>Done</button>}>x</Dialog>
        </>
      );
    }
    render(<Parent />);
    const trigger = screen.getByRole('button', { name: 'Open it' });
    trigger.focus();
    await act(async () => { fireEvent.click(trigger); });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await act(async () => { fireEvent.click(done); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('returns focus when the parent unmounts it', async () => {
    function Parent() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          {open && (
            <Dialog open onClose={() => setOpen(false)} title="T" footer={<button type="button" onClick={() => setOpen(false)}>Done</button>}>x</Dialog>
          )}
        </>
      );
    }
    render(<Parent />);
    const trigger = screen.getByRole('button', { name: 'Open it' });
    trigger.focus();
    await act(async () => { fireEvent.click(trigger); });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await act(async () => { fireEvent.click(done); });
    expect(done).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('returns focus after an unmount under StrictMode, whose replayed effects are not an unmount', async () => {
    function Parent() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          {open && (
            <Dialog open onClose={() => setOpen(false)} title="T" footer={<button type="button" onClick={() => setOpen(false)}>Done</button>}>x</Dialog>
          )}
        </>
      );
    }
    render(<StrictMode><Parent /></StrictMode>);
    const trigger = screen.getByRole('button', { name: 'Open it' });
    trigger.focus();
    await act(async () => { fireEvent.click(trigger); });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await act(async () => { fireEvent.click(done); });
    expect(trigger).toHaveFocus();
  });

  it('focuses the screen heading when the trigger is gone', async () => {
    // The dialog's action removes its own trigger, as deleting a row removes the row's delete button.
    function Parent() {
      const [open, setOpen] = useState(false);
      const [row, setRow] = useState(true);
      const finish = () => { setOpen(false); setRow(false); };
      return (
        <main>
          <h1>Screen</h1>
          {row && <button type="button" onClick={() => setOpen(true)}>Open it</button>}
          <Dialog open={open} onClose={finish} title="T" footer={<button type="button" onClick={finish}>Done</button>}>x</Dialog>
        </main>
      );
    }
    render(<Parent />);
    const trigger = screen.getByRole('button', { name: 'Open it' });
    trigger.focus();
    await act(async () => { fireEvent.click(trigger); });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await act(async () => { fireEvent.click(done); });
    expect(trigger).not.toBeInTheDocument();
    const heading = screen.getByRole('heading', { level: 1, name: 'Screen' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
  });

  it('falls back to the screen h1 when the opener is disabled when the dialog closes', async () => {
    // The dialog's action disables the button that opened it (a one-shot action): focus cannot go back there.
    function Parent() {
      const [open, setOpen] = useState(false);
      const [used, setUsed] = useState(false);
      const finish = () => { setOpen(false); setUsed(true); };
      return (
        <main>
          <h1>Screen</h1>
          <button type="button" disabled={used} onClick={() => setOpen(true)}>Open it</button>
          <Dialog open={open} onClose={finish} title="T" footer={<button type="button" onClick={finish}>Done</button>}>x</Dialog>
        </main>
      );
    }
    render(<Parent />);
    const trigger = screen.getByRole('button', { name: 'Open it' });
    trigger.focus();
    await act(async () => { fireEvent.click(trigger); });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await act(async () => { fireEvent.click(done); });
    expect(trigger).toBeDisabled();
    expect(trigger).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Screen' })).toHaveFocus();
  });

  it.each(['it went busy before the dialog opened', 'the browser does not focus a pressed button (Safari)'])('returns to the button that was pressed when %s', (why) => {
    function Host({ open }: { open: boolean }) {
      return <main><h1>Billing</h1><button type="button">Switch</button><Dialog open={open} onClose={() => {}} title="T">x</Dialog></main>;
    }
    const { rerender } = render(<Host open={false} />);
    const button = screen.getByRole('button', { name: 'Switch' });
    if (why.startsWith('it went')) {
      button.focus();
      button.blur();
    } else fireEvent.pointerDown(button);
    expect(document.body).toHaveFocus();
    rerender(<Host open />);
    rerender(<Host open={false} />);
    expect(button).toHaveFocus();
  });

  it('focuses the screen heading when nothing had focus as it opened', () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const screenOf = (open: boolean) => <main><h1>Screen</h1><Dialog open={open} onClose={() => {}} title="T">x</Dialog></main>;
    const { rerender } = render(screenOf(false));
    rerender(screenOf(true));
    rerender(screenOf(false));
    expect(screen.getByRole('heading', { level: 1, name: 'Screen' })).toHaveFocus();
  });

  it('moves no focus when a dialog that never opened unmounts', () => {
    // The screen outlives the dialog, so a wrong restore would have a heading to take focus to.
    const main = document.createElement('main');
    main.innerHTML = '<h1>Screen</h1><button type="button">Elsewhere</button>';
    document.body.append(main);
    const elsewhere = main.querySelector('button')!;
    elsewhere.focus();
    const { unmount } = render(<Dialog open={false} onClose={() => {}} title="T">x</Dialog>);
    unmount();
    expect(elsewhere).toHaveFocus();
    main.remove();
  });

  it('points aria-describedby at the body element when asked', () => {
    render(<Dialog open onClose={() => {}} title="T" describedBy="why"><p id="why">Because.</p></Dialog>);
    expect(screen.getByRole('dialog', { name: 'T' })).toHaveAccessibleDescription('Because.');
  });
});
