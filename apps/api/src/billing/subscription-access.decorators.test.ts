import { classifyAccess } from './subscription-access.decorators';

const none = { export: false, allowWhenReadOnly: false, perCommand: false };

describe('classifyAccess (D-049)', () => {
  it('GET and HEAD are read, or export when marked', () => {
    expect(classifyAccess('GET', none)).toBe('read');
    expect(classifyAccess('head', none)).toBe('read');
    expect(classifyAccess('GET', { ...none, export: true })).toBe('export');
  });

  it('any other method is write unless marked exempt; the export mark does not change a write', () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(classifyAccess(m, none)).toBe('write');
    expect(classifyAccess('POST', { ...none, export: true })).toBe('write');
    expect(classifyAccess('PATCH', { ...none, allowWhenReadOnly: true })).toBe('exempt');
    expect(classifyAccess('POST', { ...none, perCommand: true })).toBe('exempt');
  });

  it('an exempt mark on a GET does not make it exempt from the export rule', () => {
    expect(classifyAccess('GET', { export: true, allowWhenReadOnly: true, perCommand: false })).toBe('export');
  });
});
