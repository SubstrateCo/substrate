import type { PickerAgent, PickerPerson } from "@substrate/contracts/people/picker";

import type { PersonSearchItem } from "./person-search-result";
import { actorIdentity } from "@/lib/actors/identity";

export const personSearchLimit = 5;

export type PersonSearchMatch =
  | { kind: "person"; person: PickerPerson; item: PersonSearchItem }
  | { kind: "agent"; agent: PickerAgent; item: PersonSearchItem };

/**
 * People and agents whose name starts a word in the query, or whose email contains it. Name matches
 * come first, so typing "sam" lists Sam before someone at sample.com.
 */
export function personSearchMatches(
  query: string,
  people: readonly PickerPerson[],
  agents: readonly PickerAgent[],
): PersonSearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const namesMatch = (name: string) =>
    name
      .toLowerCase()
      .split(/\s+/)
      .some((word) => word.startsWith(needle)) || name.toLowerCase().startsWith(needle);
  const byName: PersonSearchMatch[] = [];
  const byEmail: PersonSearchMatch[] = [];
  for (const person of people) {
    const match: PersonSearchMatch = {
      kind: "person",
      person,
      item: {
        id: `person-${person.id}`,
        name: person.name,
        actor: actorIdentity({ ...person, type: "human" }),
        detail: person.email,
      },
    };
    if (namesMatch(person.name)) byName.push(match);
    else if (person.email.toLowerCase().includes(needle)) byEmail.push(match);
  }
  for (const agent of agents)
    if (namesMatch(agent.name))
      byName.push({
        kind: "agent",
        agent,
        item: {
          id: `agent-${agent.id}`,
          name: agent.name,
          actor: actorIdentity({ ...agent, type: "agent" }),
          detail: "Agent",
        },
      });
  return [...byName, ...byEmail].slice(0, personSearchLimit);
}
