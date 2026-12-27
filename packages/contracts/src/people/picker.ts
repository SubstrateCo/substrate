import type { AgentAvatarCode } from "../agents/avatar.ts";

/** A workspace person offered by a people picker. */
export type PickerPerson = { id: string; name: string; email: string; image?: string | null };

/** An owned, enabled agent offered alongside workspace people. */
export type PickerAgent = { id: string; name: string; avatar: AgentAvatarCode };

/** An address without a person represents someone to invite. Agents use IDs, never email. */
export type PickedRecipient =
  | { email: string; person?: PickerPerson; agent?: never }
  | { agent: PickerAgent; email?: never; person?: never };

export const normalizeRecipient = (value: string) => value.trim().toLowerCase();

/** A blank filter matches everyone, including agents without an email. */
export function personFilter(query: string) {
  const search = normalizeRecipient(query);
  return (person: { name: string; email?: string | null }) =>
    !search ||
    person.name.toLowerCase().includes(search) ||
    !!person.email?.toLowerCase().includes(search);
}

/** People who match the query by name or email and are not chosen yet, in their given order. */
export function matchPeople(
  people: readonly PickerPerson[],
  query: string,
  chosen: readonly PickedRecipient[],
) {
  const matches = personFilter(query);
  const taken = new Set(
    chosen.map((recipient) =>
      recipient.email === undefined ? undefined : normalizeRecipient(recipient.email),
    ),
  );
  return people.filter((person) => !taken.has(normalizeRecipient(person.email)) && matches(person));
}
