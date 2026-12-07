import {
  personSearchMatches as sharedPersonSearchMatches,
  searchResultItems as sharedSearchResultItems,
  type PersonSearchItem,
  type PersonSearchMatch as SharedPersonSearchMatch,
  type SearchHit,
} from "@substrate/contracts/context/search-items";
import type { PickerAgent, PickerPerson } from "@substrate/contracts/people/picker";
import type { EntityType } from "@substrate/contracts/records";

import { actorIdentity, type ActorIdentity } from "@/lib/actors/identity";
import { messageLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";

/** Links each search result to the web page that opens it, and drops records whose app is off. */
export function searchResultItems<T extends SearchHit>(
  hits: T[],
  organizationId: string,
  apps: { entityEnabled: (type: EntityType) => boolean },
): (T & { link: RecordLink })[] {
  return sharedSearchResultItems(hits, apps, {
    record: (target) => recordLink(organizationId, target),
    message: (conversationId, messageId) => messageLink(organizationId, conversationId, messageId),
  });
}

export type PersonSearchMatch = SharedPersonSearchMatch & {
  item: PersonSearchItem & { actor: ActorIdentity };
};

/** The shared people and agent matches, with the identity their avatar shows. */
export function personSearchMatches(
  query: string,
  people: readonly PickerPerson[],
  agents: readonly PickerAgent[],
): PersonSearchMatch[] {
  return sharedPersonSearchMatches(query, people, agents).map((match) => ({
    ...match,
    item: {
      ...match.item,
      actor:
        match.kind === "agent"
          ? actorIdentity({ ...match.agent, type: "agent" })
          : actorIdentity({ ...match.person, type: "human" }),
    },
  }));
}
