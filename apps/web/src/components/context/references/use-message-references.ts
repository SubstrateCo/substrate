import type { MessagePageContext } from "@/api/context/links";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink, recordLink } from "@/lib/navigation/record-links";

export type MessageContextState = {
  data?: MessagePageContext;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
};

export function useMessageReferences(context: MessageContextState): WorkspaceReference[] {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  if (context.error) return [];
  return [
    ...(context.data?.messaging ?? []).map((reference) => ({
      id: reference.id,
      kind: reference.kind,
      label: reference.title,
      link: messageLink(organizationId, reference.conversationId, reference.threadId ?? undefined),
    })),
    ...(context.data?.links ?? [])
      .filter((link) => apps.entityEnabled(link.entityType))
      .map((link) => ({
        id: link.entityId,
        kind: link.entityType,
        label: link.title,
        status:
          link.status && link.statusName
            ? { value: link.status, label: link.statusName }
            : undefined,
        link: recordLink(organizationId, link),
      })),
    ...(context.data?.people ?? []).map((person) => ({
      id: person.id,
      kind: "person" as const,
      label: person.name,
    })),
    ...(context.data?.agents ?? []).map((agent) => ({
      id: agent.id,
      kind: "agent" as const,
      label: agent.name,
    })),
  ];
}
