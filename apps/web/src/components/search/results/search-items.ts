import { contextTargetTypes, type ContextSearchKind } from "@substrate/contracts/context/input";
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

/** Links each search result to the page that opens it, and drops records whose app is off. */
export function searchResultItems<T extends SearchHit>(
  hits: T[],
  organizationId: string,
  apps: { entityEnabled: (type: EntityType) => boolean },
): (T & { link: RecordLink; intent?: NavigationIntent })[] {
  return hits.flatMap((item) => {
    const entityType = contextTargetTypes.find((type) => type === item.kind);
    if (entityType) {
      if (!apps.entityEnabled(entityType)) return [];
      const target = {
        entityType,
        entityId: item.id,
        location: item.location,
      };
      const link = recordLink(organizationId, target);
      const intent: NavigationIntent | undefined = recordIntent(organizationId, target);
      return [{ ...item, link, intent }];
    }
    if (!item.conversationId) return [];
    const link = messageLink(
      organizationId,
      item.conversationId,
      item.kind === "message" ? item.id : undefined,
    );
    // A readable search excerpt is not membership or permission to fetch a channel's history.
    const intent: NavigationIntent | undefined =
      item.kind === "channel" && item.membership === "joined"
        ? { organizationId, kind: "conversation", id: item.conversationId }
        : undefined;
    return [{ ...item, link, intent }];
  });
}

type PersonSearchItem = {
  id: string;
  name: string;
  actor: ActorIdentity;
  /** The second line, such as the person's email. */
  detail?: string;
};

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
        },
      });
  return [...byName, ...byEmail].slice(0, personSearchLimit);
}
