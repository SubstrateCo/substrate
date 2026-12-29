import type { EntityType } from "@substrate/contracts/records";

import { useMemo } from "react";

import { isAccessFailure } from "@/api/access-failure";
import type { MessagePageContext } from "@/api/context/links";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink, recordIntent, recordLink } from "@/lib/navigation/record-links";

export type MessageContextState = {
  data?: MessagePageContext;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
};

/**
 * One message's context from a context page query. A placeholder page from earlier messages may
 * not hold this message yet, so the message is still loading.
 */
export function pageMessageContext(
  page: {
    data?: ReadonlyMap<string, MessagePageContext>;
    isPending: boolean;
    isPlaceholderData: boolean;
    error: Error | null;
    refetch: () => void;
  },
  messageId: string | undefined,
): MessageContextState {
  const data = messageId === undefined ? undefined : page.data?.get(messageId);
  return {
    data,
    loading: page.isPending || (page.isPlaceholderData && !data),
    error: page.error,
    onRetry: () => page.refetch(),
  };
}

/** Keep cached names on a transient failure, but never after access is denied. */
export function messageReferences(
  organizationId: string,
  entityEnabled: (type: EntityType) => boolean,
  { data, error }: Pick<MessageContextState, "data" | "error">,
): WorkspaceReference[] {
  if (!data || isAccessFailure(error)) return [];
  return [
    ...data.messaging.map((reference) => ({
      id: reference.id,
      kind: reference.kind,
      label: reference.title,
      link: messageLink(
        organizationId,
        reference.conversationId,
        reference.kind === "message" ? reference.id : (reference.threadId ?? undefined),
        undefined,
        reference.kind === "message" ? "auto" : undefined,
      ),
    })),
    ...data.links
      .filter((link) => entityEnabled(link.entityType))
      .map((link) => ({
        id: link.entityId,
        kind: link.entityType,
        label: link.title,
        status:
          link.status && link.statusName
            ? { value: link.status, label: link.statusName }
            : undefined,
        link: recordLink(organizationId, link),
        intent: recordIntent(organizationId, link),
      })),
    ...data.people.map((person) => ({
      id: person.id,
      kind: "person" as const,
      label: person.name,
    })),
    ...data.agents.map((agent) => ({
      id: agent.id,
      kind: "agent" as const,
      label: agent.name,
    })),
  ];
}

export function useMessageReferences(context: MessageContextState): WorkspaceReference[] {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const { data, error } = context;
  return useMemo(
    () => messageReferences(organizationId, apps.entityEnabled, { data, error }),
    [organizationId, apps.entityEnabled, data, error],
  );
}
