/** Lists longer than this offer a filter. */
export const peopleFilterThreshold = 8;

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Owners first, then everyone else by name. */
export function ownersFirst<T>(
  items: readonly T[],
  owner: (item: T) => boolean,
  name: (item: T) => string,
) {
  return [...items].sort(
    (a, b) => Number(owner(b)) - Number(owner(a)) || name(a).localeCompare(name(b)),
  );
}
