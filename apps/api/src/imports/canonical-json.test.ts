import { canonicalJson, sha256Hex } from './canonical-json';

describe('canonicalJson', () => {
  it('sorts keys at every depth, so key order never changes the text', () => {
    const a = [{ row: 3, cells: { qty: { t: 'n', v: 5 }, code: { v: 'A', t: 's' } }, custom: {} }];
    const b = [{ custom: {}, cells: { code: { t: 's', v: 'A' }, qty: { v: 5, t: 'n' } }, row: 3 }];
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalJson(a)).toBe('[{"cells":{"code":{"t":"s","v":"A"},"qty":{"t":"n","v":5}},"custom":{},"row":3}]');
  });

  it('keeps nulls, escapes text and drops undefined members', () => {
    expect(canonicalJson({ b: null, a: 'ن"', c: undefined })).toBe('{"a":"ن\\"","b":null}');
  });

  it('hashes to lowercase hex', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
