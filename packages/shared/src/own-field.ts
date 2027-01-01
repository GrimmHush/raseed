/**
 * The value an object itself holds under `key`, or undefined. For a custom field's key, which is the company's own word:
 * `values['constructor']` of any plain object is the function it inherits, never a blank. (Not `Object.hasOwn`: it is
 * above the browser floor.)
 */
export function ownField<T>(values: Readonly<Record<string, T>> | null | undefined, key: string): T | undefined {
  return values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;
}
