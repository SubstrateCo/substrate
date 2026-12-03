import { contextTargetTypes, type ContextSearchKind } from "@substrate/contracts/context/input";
import type { EntityType } from "@substrate/contracts/records";

import { messageLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";

type SearchHit = {
  id: string;
  kind: ContextSearchKind;
  conversationId?: string | null;
  location?: string | null;
};

/** Links each search result to the page that opens it, and drops records whose app is off. */
export function searchResultItems<T extends SearchHit>(
  hits: T[],
  organizationId: string,
  apps: { entityEnabled: (type: EntityType) => boolean },
): (T & { link: RecordLink })[] {
  return hits.flatMap((item) => {
    const entityType = contextTargetTypes.find((type) => type === item.kind);
    if (entityType) {
      if (!apps.entityEnabled(entityType)) return [];
      const link = recordLink(organizationId, {
        entityType,
        entityId: item.id,
        location: item.location,
      });
      return [{ ...item, link }];
    }
    if (!item.conversationId) return [];
    const link = messageLink(
      organizationId,
      item.conversationId,
      item.kind === "message" ? item.id : undefined,
    );
    return [{ ...item, link }];
  });
}
