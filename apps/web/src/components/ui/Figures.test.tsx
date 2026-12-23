import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatQtyUnit } from '@raseed/shared';
import { initI18n, setLocale } from '../../i18n';
import { Money, Quantity } from './Figures';

describe('Money and Quantity (M28)', () => {
  beforeEach(async () => { await initI18n(); });

  it.each(['en', 'ar'] as const)('format as the shared helpers do, with Western digits, in %s', async (locale) => {
    await setLocale(locale);
    const { container } = render(<><Money value="1234.5" /><Quantity value="12.50" unit="m3" /></>);
    const [money, quantity] = container.querySelectorAll('bdi');
    expect(money).toHaveTextContent('1,234.50');
    expect(quantity!.textContent).toBe(formatQtyUnit('12.50', 'm3', locale));
  });

  it('show a dash, or what the caller asks for, when there is no figure', async () => {
    const { container } = render(<><Money value={null} />|<Quantity value={null} unit="kg" empty="" /></>);
    expect(container.textContent).toBe('\u2014|');
  });
});
