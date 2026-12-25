/** Lists longer than this offer a filter. */
export const peopleFilterThreshold = 8;

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export const normalize = (value: string) => value.trim().toLowerCase();

/** Whether a person matches a filter by name or email. A blank filter matches everyone. */
export function matchesPerson(person: { name: string; email?: string | null }, query: string) {
  const search = normalize(query);
  return (
    !search ||
    person.name.toLowerCase().includes(search) ||
    !!person.email?.toLowerCase().includes(search)
  );
}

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
