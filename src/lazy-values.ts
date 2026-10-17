/** Prepare a value, or remember its failure, only when a consumer first needs it. */
export function lazyValues<T extends Record<string, () => unknown>>(
  factories: T
): { readonly [K in keyof T]: ReturnType<T[K]> } {
  const values = {} as { readonly [K in keyof T]: ReturnType<T[K]> };
  for (const key of Object.keys(factories) as (keyof T)[]) {
    let result: { value: unknown } | { error: unknown } | undefined;
    Object.defineProperty(values, key, {
      enumerable: true,
      get() {
        if (result === undefined) {
          try { result = { value: factories[key]!() }; }
          catch (error) { result = { error }; }
        }
        if ('error' in result) throw result.error;
        return result.value;
      }
    });
  }
  return values;
}
