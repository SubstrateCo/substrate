export function countArrayReads<T>(items: T[]) {
  let reads = 0;
  for (const [index, value] of items.entries())
    Object.defineProperty(items, index, {
      get() {
        reads++;
        return value;
      },
    });
  return () => reads;
}
