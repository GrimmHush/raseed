import { expect, it } from 'vitest';
import { cellLabel } from './cellLabel';

it('gives the label as data-label, which the card draws on its own line', () => {
  expect(cellLabel('Assigned')).toEqual({ 'data-label': 'Assigned' });
  expect(cellLabel('المخصص')).toEqual({ 'data-label': 'المخصص' });
});
