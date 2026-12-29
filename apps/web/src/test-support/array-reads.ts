export function countArrayReads(...arrays: unknown[][]) {
  let reads = 0;
  for (const items of arrays) {
    for (const [index, value] of items.entries())
      Object.defineProperty(items, index, {
        get() {
          reads++;
          return value;
        },
      });
  }
  return () => reads;
}
