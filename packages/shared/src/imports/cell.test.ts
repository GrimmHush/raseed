import { describe, expect, it } from 'vitest';
import { cleanCellText } from './cell';

const ch = (code: number) => String.fromCharCode(code);

describe('cleanCellText', () => {
  it('drops direction marks, reads NBSP as a space and trims', () => {
    expect(cleanCellText(`${ch(0x200f)} CEM${ch(0xa0)}001 ${ch(0x2066)}`)).toBe('CEM 001');
  });

  it('drops NUL and the other C0 controls and DEL, which jsonb refuses or nobody typed', () => {
    expect(cleanCellText(`c${ch(0)}d`)).toBe('cd');
    expect(cleanCellText(`a${ch(1)}b${ch(0x1f)}c${ch(0x7f)}d`)).toBe('abcd');
  });

  it('turns tab, newline and carriage return into spaces', () => {
    expect(cleanCellText(`line one${ch(10)}line${ch(9)}two${ch(13)}${ch(10)}x`)).toBe('line one line two  x');
  });
});
