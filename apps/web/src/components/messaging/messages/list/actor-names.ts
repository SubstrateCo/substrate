import type { ActorIdentity } from "@/lib/actors/identity";

/** "Maya", "Maya and Sam", or "Maya, Sam, and 2 others". */
export function listNames(names: readonly string[]) {
  const [first, second, ...rest] = names;
  if (!second) return first;
  if (rest.length === 0) return `${first} and ${second}`;
  return `${first}, ${second}, and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}

export function actorNames(authors: readonly { actor: ActorIdentity }[]) {
  return listNames(authors.map(({ actor }) => actor.name));
}
