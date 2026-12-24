import { describe, expect, it } from 'vitest';
import config from '../../../tailwind.config';

type Scale = Record<string, string>;
const ext = config.theme!.extend!;
const colors = ext.colors as unknown as Record<string, string | Scale>;
const brand = colors.brand as Scale;
const shadows = ext.boxShadow as unknown as Scale;

describe('design tokens', () => {
  it('has the teal brand scale, navy and the dark frame', () => {
    expect(brand[700]).toBe('#0f766e');
    expect(Object.keys(brand)).toHaveLength(11);
    expect(colors.navy).toBe('#0c4a6e');
    expect(brand[950]).toBe('#042f2e'); // the frame
  });

  it('has surface, ink, status colours, radii and shadows', () => {
    expect(colors.surface).toBe('#f7f8f9');
    expect(colors.ink).toEqual({ DEFAULT: '#172b4d', muted: '#44546f', subtle: '#626f86' });
    for (const k of ['success', 'warning', 'danger', 'info']) {
      expect(Object.keys(colors[k] as Scale).sort()).toEqual(['50', '600', '700']);
    }
    expect(ext.borderRadius).toEqual({ card: '20px', control: '12px' });
    expect(shadows.card).toBe('0 1px 2px rgba(9,30,66,.05)');
    expect(shadows.raised).toBe('0 12px 40px rgba(9,30,66,.18)');
  });

  it('has the md type size between sm and base', () => {
    expect(ext.fontSize).toEqual({ md: ['0.9375rem', { lineHeight: '1.5rem' }] });
  });
});
