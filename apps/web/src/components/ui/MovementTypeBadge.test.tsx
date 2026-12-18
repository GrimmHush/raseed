import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { MovementType, type MovementTypeValue } from '@raseed/shared';
import { initI18n, setLocale } from '../../i18n';
import en from '../../locales/en/movements.json';
import ar from '../../locales/ar/movements.json';
import { MovementTypeBadge, MOVEMENT_TYPE_TONE } from './MovementTypeBadge';

const TYPES = Object.values(MovementType) as MovementTypeValue[];

beforeAll(async () => {
  await initI18n();
});

describe('MovementTypeBadge', () => {
  it('gives every movement type its translated label and a hidden icon', async () => {
    await setLocale('en');
    for (const type of TYPES) {
      const { container, unmount } = render(<MovementTypeBadge type={type} />);
      const badge = container.firstElementChild as HTMLElement;
      // The text is the type's label and nothing else: it is what a screen reader says for the cell.
      expect(badge.textContent).toBe(en.types[type]);
      const icon = badge.querySelector('svg');
      expect(icon, type).not.toBeNull();
      expect(icon!.getAttribute('aria-hidden')).toBe('true');
      unmount();
    }
  });

  it('mirrors the directional return icons in RTL, and only those (checklist 06)', () => {
    for (const type of TYPES) {
      const { container, unmount } = render(<MovementTypeBadge type={type} />);
      const mirrored = container.querySelector('svg')!.classList.contains('rtl:-scale-x-100');
      expect(mirrored, type).toBe(type === 'RETURN_FROM_SITE' || type === 'RETURN_TO_SUPPLIER');
      unmount();
    }
  });

  it('says the Arabic label in Arabic', async () => {
    await setLocale('ar');
    render(<MovementTypeBadge type="TRANSFER_IN" />);
    expect(screen.getByText(ar.types.TRANSFER_IN)).toBeTruthy();
    await setLocale('en');
  });

  it('still renders a type this build does not know, with an icon and no family colour', async () => {
    await setLocale('en');
    const known = render(<MovementTypeBadge type="RECEIPT" />).container.firstElementChild!.className;
    const { container } = render(<MovementTypeBadge type={'FUTURE_TYPE' as MovementTypeValue} />);
    const badge = container.firstElementChild as HTMLElement;
    expect(badge.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(badge.className).not.toBe(known);
  });

  // A type named like an Object.prototype member must not resolve through the prototype chain.
  it("renders a type named like a prototype member ('constructor') as the plain unknown badge", async () => {
    await setLocale('en');
    const unknown = render(<MovementTypeBadge type={'FUTURE_TYPE' as MovementTypeValue} />).container.firstElementChild!.className;
    let badge: HTMLElement | null = null;
    expect(() => {
      badge = render(<MovementTypeBadge type={'constructor' as MovementTypeValue} />).container.firstElementChild as HTMLElement;
    }).not.toThrow();
    expect(badge!.className).toBe(unknown);
    expect(badge!.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('colours each family of types with its own token', async () => {
    await setLocale('en');
    const classOf = (type: MovementTypeValue) => {
      const { container, unmount } = render(<MovementTypeBadge type={type} />);
      const cls = (container.firstElementChild as HTMLElement).className;
      unmount();
      return cls;
    };
    // One representative per family: receipt, issue, return, transfer, adjustment (correction), void, opening.
    const families: MovementTypeValue[] = ['RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'TRANSFER_OUT', 'ADJUSTMENT', 'VOID', 'OPENING_BALANCE'];
    const classes = families.map(classOf);
    expect(new Set(classes).size).toBe(families.length);
    // The two halves of a family share a colour, so the colour reads as the kind of movement.
    expect(classOf('RETURN_TO_SUPPLIER')).toBe(classOf('RETURN_FROM_SITE'));
    expect(classOf('TRANSFER_IN')).toBe(classOf('TRANSFER_OUT'));
    // Every type has a tone: a type added to the enum without one is a compile error and this check.
    expect(Object.keys(MOVEMENT_TYPE_TONE).sort()).toEqual([...TYPES].sort());
  });

  it('a voided movement is struck through and muted, off its family colour', async () => {
    await setLocale('en');
    const { container } = render(<MovementTypeBadge type="RECEIPT" voided />);
    const badge = container.firstElementChild as HTMLElement;
    expect(badge.className).toContain('text-ink-subtle');
    expect(badge.className).not.toContain('bg-success-50');
    expect(screen.getByText('Receipt').className).toContain('line-through');
  });
});
