import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { Card } from './Card';
import { TableWrap } from './TableWrap';

const table = <table><caption>Lines</caption><tbody><tr><td>1</td></tr></tbody></table>;

describe('TableWrap', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });

  it('is a region named as a table, holding the table', () => {
    render(<TableWrap label="Transfer lines">{table}</TableWrap>);
    const region = screen.getByRole('region', { name: 'Table: Transfer lines' });
    expect(region).toContainElement(screen.getByRole('table'));
    expect(region).toHaveClass('overflow-x-auto', 'relative');
  });

  it('is never named the same as the titled card around it', () => {
    render(<Card title="Invoices"><TableWrap label="Invoices">{table}</TableWrap></Card>);
    expect(screen.getByRole('region', { name: 'Invoices' }).tagName).toBe('SECTION');
    expect(screen.getByRole('region', { name: 'Table: Invoices' })).toHaveAttribute('tabindex', '0');
  });

  it('says it in Arabic too', async () => {
    await setLocale('ar');
    render(<TableWrap label="الفواتير">{table}</TableWrap>);
    expect(screen.getByRole('region', { name: 'جدول: الفواتير' })).toBeInTheDocument();
  });

  it('can be named by a heading elsewhere on the page', () => {
    render(<><h2 id="h">Invoices</h2><TableWrap labelledBy="h">{table}</TableWrap></>);
    const region = screen.getByRole('region', { name: 'Invoices' });
    expect(region).toHaveAttribute('aria-labelledby', 'h');
    expect(region).not.toHaveAttribute('aria-label');
  });

  it('takes keyboard focus in tab order, so a wide table can be scrolled with the arrow keys', async () => {
    render(<><button type="button">before</button><TableWrap label="Lines">{table}</TableWrap></>);
    await userEvent.click(screen.getByRole('button', { name: 'before' }));
    await userEvent.tab();
    expect(screen.getByRole('region', { name: 'Table: Lines' })).toHaveFocus();
  });

  it('keeps extra classes alongside its own', () => {
    render(<TableWrap label="Log" className="rounded-card border">{table}</TableWrap>);
    expect(screen.getByRole('region', { name: 'Table: Log' })).toHaveClass('overflow-x-auto', 'rounded-card', 'border');
  });

  it('sticky bounds the box vertically', () => {
    render(<TableWrap label="Log" sticky>{table}</TableWrap>);
    expect(screen.getByRole('region', { name: 'Table: Log' })).toHaveClass('table-scroll-y');
  });

  it('is not bounded unless asked', () => {
    render(<TableWrap label="Log">{table}</TableWrap>);
    expect(screen.getByRole('region', { name: 'Table: Log' })).not.toHaveClass('table-scroll-y');
  });

  it('a windowed table keeps its own height and no bound class', () => {
    render(<TableWrap label="Log" sticky maxHeight={400}>{table}</TableWrap>);
    const region = screen.getByRole('region', { name: 'Table: Log' });
    expect(region).not.toHaveClass('table-scroll-y');
    expect(region).toHaveStyle({ maxHeight: '400px', overflowY: 'auto' });
  });
});
