export function firstById<T>(rows: readonly T[], idFor: (row: T) => string | null) {
  const first = new Map<string, T>();
  for (const row of rows) {
    const id = idFor(row);
    if (id && !first.has(id)) first.set(id, row);
  }
  return first;
}
