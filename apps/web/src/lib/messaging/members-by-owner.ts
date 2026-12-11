import type { ActorType } from "@substrate/contracts/records";

type Member = {
  type: ActorType;
  userId: string | null;
  ownerUserId?: string | null;
  name: string;
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * People by name, each with their agents by name. Agents whose owner is not listed come last.
 * An agent that matches keeps its owner above it, even when the owner does not match.
 */
export function membersByOwner<M extends Member>(
  members: readonly M[],
  matches: (member: M) => boolean,
): { member: M; agents: M[] }[] {
  const people = members.filter((member) => member.type === "human").toSorted(byName);
  const owners = new Set(people.map((person) => person.userId));
  const agents = members.filter((member) => member.type === "agent").toSorted(byName);
  const owned = people.flatMap((person) => {
    const theirs = agents.filter(
      (agent) => agent.ownerUserId && agent.ownerUserId === person.userId && matches(agent),
    );
    return matches(person) || theirs.length ? [{ member: person, agents: theirs }] : [];
  });
  const unowned = agents.flatMap((agent) =>
    (!agent.ownerUserId || !owners.has(agent.ownerUserId)) && matches(agent)
      ? [{ member: agent, agents: [] }]
      : [],
  );
  return [...owned, ...unowned];
}
