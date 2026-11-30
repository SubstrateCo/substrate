import {
  contactLink,
  interactionLink,
  messageLink,
  recordLink,
  workLink,
  type RecordLink,
} from "@/lib/navigation/record-links";

type SearchHit = {
  id: string;
  kind: string;
  conversationId?: string | null;
  projectEntityId?: string | null;
  contactEntityId?: string | null;
};

export function searchResultItems<T extends SearchHit>(
  hits: T[],
  organizationId: string,
  apps: { tasks: boolean; crm: boolean },
): (T & { link: RecordLink })[] {
  return hits.flatMap((item) => {
    const shown =
      ((item.kind !== "task" && item.kind !== "project") || apps.tasks) &&
      ((item.kind !== "account" && item.kind !== "deal") || apps.crm);
    return shown ? [{ ...item, link: searchResultLink(item, organizationId) }] : [];
  });
}

function searchResultLink(item: SearchHit, organizationId: string): RecordLink {
  if (item.kind === "contact") return contactLink(organizationId, item.id);
  if (item.kind === "account" || item.kind === "deal")
    return recordLink(organizationId, item.kind === "account" ? "accounts" : "deals", item.id);
  if (item.kind === "contact_interaction")
    return item.contactEntityId
      ? contactLink(organizationId, item.contactEntityId)
      : interactionLink(organizationId, item.id);
  return item.conversationId
    ? messageLink(
        organizationId,
        item.conversationId,
        item.kind === "message" ? item.id : undefined,
      )
    : workLink(organizationId, item.projectEntityId!, item.kind === "task" ? item.id : undefined);
}
