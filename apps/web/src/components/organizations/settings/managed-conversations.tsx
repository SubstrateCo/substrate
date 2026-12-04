import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { ManagedConversations as ManagedConversationsView } from "./managed-conversations-view";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SettingsPanel } from "@/components/layout/settings-page";
import { DeleteConversationDialog } from "@/components/messaging/conversations/actions/delete-conversation-dialog";
import { conversationLabel } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import {
  deleteImpactQueryOptions,
  managedConversationsQueryOptions,
} from "@/queries/messaging/options";
import { toast } from "sonner";

export function ManagedConversations({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedConversationsQueryOptions(organizationId));
  const fallback = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<string>(fallback);
  const { remove } = useConversationManagement(organizationId);
  const impact = useQuery(deleteImpactQueryOptions(organizationId, dialog ?? undefined));
  const resource = resourceState(list);
  const target = resource.data?.find((row) => row.id === dialog);
  const name = target
    ? conversationLabel({ ...target, name: target.name ?? "this group message" })
    : "this group message";
  const deleteLabel = target?.kind === "channel" ? "Delete channel" : "Delete group";
  return (
    <SettingsPanel
      title="Conversations"
      description="Delete channels and group messages without reading them. Only resource owners can change membership."
    >
      <div ref={fallback} tabIndex={-1}>
        <ManagedConversationsView
          resource={resource}
          onRetry={() => void list.refetch()}
          onDelete={open}
        />
      </div>
      {dialog && target && (
        <DeleteConversationDialog
          name={name}
          deleteLabel={deleteLabel}
          linkedWork={impact.data?.linkedWork}
          pending={remove.isPending}
          error={remove.error ?? impact.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            remove.mutate(target.id, {
              onSuccess: () => {
                toast.success(`${name} deleted`);
                close();
              },
            })
          }
        />
      )}
    </SettingsPanel>
  );
}
