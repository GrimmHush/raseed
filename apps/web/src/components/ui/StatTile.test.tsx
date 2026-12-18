import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { StatTile } from './StatTile';

describe('StatTile', () => {
  it('with `to` is a link named by label and value', () => {
    render(<MemoryRouter><StatTile label="Open alerts" value="12" to="/alerts" /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /Open alerts/ });
    expect(link).toHaveTextContent('12');
    expect(link).toHaveAttribute('href', '/alerts');
  });

  it('without `to` is not a link', () => {
    render(<StatTile label="Items" value="40" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });

  it('renders a note as a warning badge inside the tile, under the value', () => {
    render(<StatTile label="Stock value" value="10.00" note="Provisional" noteTestId="n" />);
    const note = screen.getByTestId('n');
    expect(note).toHaveTextContent('Provisional');
    expect(note.firstElementChild!.className).toContain('text-warning-700');
    expect(screen.getByText('10.00').compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('inside a link tile the note is part of the link', () => {
    render(<MemoryRouter><StatTile label="Stock value" value="10.00" to="/x" note="Provisional" /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Provisional/ })).toHaveTextContent('10.00');
  });

  it('a danger note is a danger badge', () => {
    render(<StatTile label="Open alerts" value="248" tone="danger" note="2 urgent" noteTone="danger" noteTestId="n" />);
    expect(screen.getByTestId('n').firstElementChild!.className).toContain('text-danger-700');
  });

  it('renders a unit after the value', () => {
    render(<StatTile label="Stock value" value="10.00" unit="KES" />);
    const unit = screen.getByTestId('stat-unit');
    expect(unit.tagName).toBe('BDI');
    expect(unit).toHaveTextContent('KES');
    expect(screen.getByText('10.00').compareDocumentPosition(unit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has no unit by default', () => {
    render(<StatTile label="Items" value="40" />);
    expect(screen.queryByTestId('stat-unit')).toBeNull();
  });

  it('has no note by default', () => {
    render(<StatTile label="Items" value="40" />);
    expect(screen.queryByText('Provisional')).toBeNull();
  });
});
