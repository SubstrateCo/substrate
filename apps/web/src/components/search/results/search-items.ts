import { contextEntityTypes, type ContextSearchKind } from "@substrate/contracts/context/input";
import type { ChannelMembership } from "@substrate/contracts/messaging/input";
import type { PickerAgent, PickerPerson } from "@substrate/contracts/people/picker";
import type { EntityType } from "@substrate/contracts/records";

import { actorIdentity, type ActorIdentity } from "@/lib/actors/identity";
import {
  messageLink,
  recordIntent,
  recordLink,
  type RecordLink,
} from "@/lib/navigation/record-links";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";

type SearchHit = {
  id: string;
  kind: ContextSearchKind;
  conversationId?: string | null;
  location?: string | null;
  membership?: ChannelMembership;
};

export function searchResultItems<T extends SearchHit>(
  hits: T[],
  organizationId: string,
  apps: { entityEnabled: (type: EntityType) => boolean },
): (T & { link: RecordLink; intent?: NavigationIntent })[] {
  return hits.flatMap((item): (T & { link: RecordLink; intent?: NavigationIntent })[] => {
    const entityType = contextEntityTypes.find((type) => type === item.kind);
    if (entityType) {
      if (!apps.entityEnabled(entityType)) return [];
      const target = { entityType, entityId: item.id, location: item.location };
      return [
        {
          ...item,
          link: recordLink(organizationId, target),
          intent: recordIntent(organizationId, target),
        },
      ];
    }
    if (!item.conversationId) return [];
    const link = messageLink(
      organizationId,
      item.conversationId,
      item.kind === "message" ? item.id : undefined,
    );
    const intent: NavigationIntent | undefined =
      item.kind === "channel" && item.membership === "joined"
        ? { organizationId, kind: "conversation", id: item.conversationId }
        : undefined;
    return [{ ...item, link, intent }];
  });
}

type PersonSearchItem = { id: string; name: string; actor: ActorIdentity; detail?: string };
export const personSearchLimit = 5;
export type PersonSearchMatch =
  | { kind: "person"; person: PickerPerson; item: PersonSearchItem }
  | { kind: "agent"; agent: PickerAgent; item: PersonSearchItem };

export function personSearchMatches(
  query: string,
  people: readonly PickerPerson[],
  agents: readonly PickerAgent[],
): PersonSearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const namesMatch = (name: string) => {
    const lower = name.toLowerCase();
    return lower.startsWith(needle) || lower.split(/\s+/).some((word) => word.startsWith(needle));
  };
  const byName: PersonSearchMatch[] = [];
  const byEmail: PersonSearchMatch[] = [];
  for (const person of people) {
    const nameMatch = namesMatch(person.name);
    if (
      !nameMatch &&
      (byEmail.length === personSearchLimit || !person.email.toLowerCase().includes(needle))
    )
      continue;
    const matches = nameMatch ? byName : byEmail;
    matches.push({
      kind: "person",
      person,
      item: {
        id: `person-${person.id}`,
        name: person.name,
        actor: actorIdentity({ ...person, type: "human" }),
        detail: person.email,
      },
    });
    if (byName.length === personSearchLimit) return byName;
  }
  for (const agent of agents) {
    if (!namesMatch(agent.name)) continue;
    byName.push({
      kind: "agent",
      agent,
      item: {
        id: `agent-${agent.id}`,
        name: agent.name,
        actor: actorIdentity({ ...agent, type: "agent" }),
      },
    });
    if (byName.length === personSearchLimit) return byName;
  }
  return [...byName, ...byEmail].slice(0, personSearchLimit);
}
