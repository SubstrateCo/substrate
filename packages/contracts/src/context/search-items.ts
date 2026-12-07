import type { PickerAgent, PickerPerson } from "../people/picker.ts";
import type { EntityType } from "../records/registry.ts";
import { contextTargetTypes, type ContextSearchKind, type ContextTargetType } from "./input.ts";

/** The fields of a search result that decide where it opens. */
export type SearchHit = {
  id: string;
  kind: ContextSearchKind;
  conversationId?: string | null;
  location?: string | null;
};

/** How each client builds the link that opens a record or a message. */
export type SearchResultLinks<Link> = {
  record: (target: {
    entityType: ContextTargetType;
    entityId: string;
    location?: string | null;
  }) => Link;
  message: (conversationId: string, messageId?: string) => Link;
};

/** Links each search result to the page that opens it, and drops records whose app is off. */
export function searchResultItems<T extends SearchHit, Link>(
  hits: T[],
  apps: { entityEnabled: (type: EntityType) => boolean },
  links: SearchResultLinks<Link>,
): (T & { link: Link })[] {
  return hits.flatMap((item) => {
    const entityType = contextTargetTypes.find((type) => type === item.kind);
    if (entityType) {
      if (!apps.entityEnabled(entityType)) return [];
      const link = links.record({ entityType, entityId: item.id, location: item.location });
      return [{ ...item, link }];
    }
    if (!item.conversationId) return [];
    const link = links.message(item.conversationId, item.kind === "message" ? item.id : undefined);
    return [{ ...item, link }];
  });
}

/** Search result pages after the person joins a channel from them: its results show it joined. */
export function markJoined<T extends { conversationId?: string | null; membership?: unknown }>(
  pages: readonly (readonly T[])[],
  conversationId: string,
): T[][] {
  return pages.map((page) =>
    page.map((item) =>
      item.conversationId === conversationId && item.membership
        ? { ...item, membership: "joined" as const }
        : item,
    ),
  );
}

export type PersonSearchItem = {
  id: string;
  name: string;
  /** The second line, such as the person's email or "Agent". */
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
      item: { id: `person-${person.id}`, name: person.name, detail: person.email },
    };
    if (namesMatch(person.name)) byName.push(match);
    else if (person.email.toLowerCase().includes(needle)) byEmail.push(match);
  }
  for (const agent of agents)
    if (namesMatch(agent.name))
      byName.push({
        kind: "agent",
        agent,
        item: { id: `agent-${agent.id}`, name: agent.name, detail: "Agent" },
      });
  return [...byName, ...byEmail].slice(0, personSearchLimit);
}
