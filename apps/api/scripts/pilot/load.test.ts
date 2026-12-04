import { apiUrl } from './load';

describe('apiUrl', () => {
  it('keeps a path prefix on the base (the web origin serves the API under /api)', () => {
    expect(apiUrl('http://localhost:8080/api', '/auth/signup')).toBe('http://localhost:8080/api/auth/signup');
    expect(apiUrl('http://localhost:8080/api/', '/auth/signup')).toBe('http://localhost:8080/api/auth/signup');
  });

  it('joins onto a bare origin', () => {
    expect(apiUrl('http://127.0.0.1:3000', '/imports/1/commit')).toBe('http://127.0.0.1:3000/imports/1/commit');
    expect(apiUrl('http://127.0.0.1:3000/', 'billing/summary')).toBe('http://127.0.0.1:3000/billing/summary');
  });
});
