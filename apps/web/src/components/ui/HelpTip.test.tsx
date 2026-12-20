import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { HelpTip } from './HelpTip';

function setup(href?: string) {
  render(
    <MemoryRouter>
      <HelpTip label="What is this?" href={href} hrefLabel="Learn more">The explanation.</HelpTip>
      <button type="button">Elsewhere</button>
    </MemoryRouter>,
  );
  return screen.getByRole('button', { name: 'What is this?' });
}

describe('HelpTip', () => {
  it('is closed by default: the note is not in the document and aria-expanded is false', () => {
    const tip = setup();
    expect(tip).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('a click opens it, a second click closes it', async () => {
    const tip = setup();
    await userEvent.click(tip);
    expect(tip).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('note')).toHaveTextContent('The explanation.');
    expect(tip.getAttribute('aria-controls')).toBe(screen.getByRole('note').id);
    await userEvent.click(tip);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('a press on the link does not close it when the browser does not focus the link (Safari)', async () => {
    const tip = setup('/help/valuation');
    await userEvent.click(tip);
    const link = screen.getByRole('link', { name: 'Learn more' });
    fireEvent.mouseDown(link);
    fireEvent.blur(tip, { relatedTarget: null });
    expect(screen.getByRole('link', { name: 'Learn more' })).toBeInTheDocument();
  });

  it('Escape from the link closes it and returns focus to the button', async () => {
    const tip = setup('/help/valuation');
    await userEvent.click(tip);
    await userEvent.tab();
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(tip).toHaveFocus();
  });

  it('moving focus outside closes it', async () => {
    const tip = setup();
    await userEvent.click(tip);
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(tip).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('with href it renders a link to it inside the note', async () => {
    const tip = setup('/help/valuation');
    await userEvent.click(tip);
    const link = screen.getByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('href', '/help/valuation');
    expect(screen.getByRole('note')).toContainElement(link);
  });
});
