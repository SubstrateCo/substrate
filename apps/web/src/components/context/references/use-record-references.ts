import type { RecordLabel } from "@substrate/contracts/context/input";
import {
  isReferenceEntityKind,
  referenceKindOf,
  referenceTokenPattern,
  type ReferenceKind,
} from "@substrate/contracts/messaging/references";

import { useQuery } from "@tanstack/react-query";

import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink, recordLink } from "@/lib/navigation/record-links";
import { recordLabelsOptions } from "@/queries/context/links";

const labelLimit = 50;

/** The label type that a reference of each kind resolves to. A record resolves to its own type. */
function labelType(kind: ReferenceKind): RecordLabel["type"] {
  if (kind === "person" || kind === "agent") return "actor";
  if (kind === "channel") return "conversation";
  if (kind === "thread") return "message";
  return kind;
}

function referenceLink(organizationId: string, kind: ReferenceKind, label: RecordLabel) {
  if (isReferenceEntityKind(kind))
    return recordLink(organizationId, {
      entityType: kind,
      entityId: label.id,
      location: label.location,
    });
  if (kind === "channel") return messageLink(organizationId, label.id);
  if (kind === "thread" && label.conversationId)
    return messageLink(organizationId, label.conversationId, label.id);
  return undefined;
}

export function useRecordReferences(body: string) {
  const { organizationId } = useWorkspaceScope();
  const tokens = [...body.matchAll(referenceTokenPattern)].flatMap((match) => {
    const kind = referenceKindOf(match[1]!);
    return kind ? [{ kind, id: match[2]! }] : [];
  });
  const ids = [...new Set(tokens.map((token) => token.id))].slice(0, labelLimit);
  const labels = useQuery(recordLabelsOptions(organizationId, ids));
  const byId = new Map((labels.data ?? []).map((label) => [label.id, label] as const));
  const references = tokens.flatMap(({ kind, id }): WorkspaceReference[] => {
    const label = byId.get(id);
    if (label?.type !== labelType(kind)) return [];
    return [{ id, kind, label: label.title, link: referenceLink(organizationId, kind, label) }];
  });
  return { references, loading: ids.length > 0 && labels.isPending };
}
