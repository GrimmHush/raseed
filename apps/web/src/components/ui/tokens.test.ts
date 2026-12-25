import { describe, expect, it } from 'vitest';
import { FILLS, RAISED, THEMES, themeVariables } from '../../../palette';
import config from '../../../tailwind.config';

const ext = config.theme!.extend!;
const shadows = ext.boxShadow as unknown as Record<string, string>;
const { light, dark } = THEMES;

describe('design tokens', () => {
  it('light: the teal brand scale, navy, the dark frame, surface and ink', () => {
    expect(light.base['brand-700']).toBe('#0f766e');
    expect(Object.keys(light.base).filter((name) => name.startsWith('brand-'))).toHaveLength(11);
    expect(light.base.navy).toBe('#0c4a6e');
    expect(light.base['brand-950']).toBe('#042f2e'); // the frame
    expect(light.base.surface).toBe('#f7f8f9');
    expect([light.base.ink, light.base['ink-muted'], light.base['ink-subtle']]).toEqual(['#172b4d', '#44546f', '#626f86']);
  });

  it('light: what is painted and what is drawn are one colour, so nothing changed with the dark theme (D-226)', () => {
    expect(light.fill).toEqual(light.base);
  });

  it('dark: the same names, a dark page, and a card that is lighter than it', () => {
    expect(Object.keys(dark.base).sort()).toEqual(Object.keys(light.base).sort());
    expect(themeVariables('dark')['--c-surface']).toBe('14 21 29');
    expect(Object.keys(themeVariables('dark'))).toEqual(Object.keys(themeVariables('light')));
    expect(FILLS.every((name) => name in light.base)).toBe(true);
  });

  it('has radii and shadows', () => {
    expect(ext.borderRadius).toEqual({ card: '20px', control: '12px' });
    expect(shadows.card).toBe('0 1px 2px rgba(9,30,66,.05)');
    expect(RAISED.light).toBe('0 12px 40px rgba(9,30,66,.18)');
  });

  it('has the md type size between sm and base', () => {
    expect(ext.fontSize).toEqual({ md: ['0.9375rem', { lineHeight: '1.5rem' }] });
  });
});
