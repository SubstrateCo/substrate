import { useState } from "react";
import { View } from "react-native";

import { PanelSheet, SheetSection } from "../shared/panel-sheet";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { conversationLabel } from "@/features/messaging/conversations/conversation-rules";
import {
  useConversationManagement,
  useDeleteImpact,
} from "@/features/messaging/queries/conversations/use-conversation-management";
import { useManagedConversations } from "@/features/messaging/queries/conversations/use-managed-conversations";
import type { ManagedConversation } from "@/features/messaging/types";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";

export function ManagedConversationsSheet({
  organizationId,
  onClose,
}: {
  organizationId: string;
  onClose: () => void;
}) {
  const { access, list } = useManagedConversations(organizationId);
  const [selected, setSelected] = useState<string>();
  const target =
    !list.error && access.allowed ? list.data?.find((row) => row.id === selected) : undefined;
  return (
    <PanelSheet title="Manage conversations" onClose={onClose}>
      <Text className="text-sm text-muted-foreground">
        Clean up channels and group messages. This does not grant message access or membership
        management.
      </Text>
      {access.isPending || (access.allowed && list.isPending) ? (
        <LoadingRows label="Loading managed conversations" />
      ) : null}
      {access.error || list.error ? (
        <ErrorState
          error={access.error ?? list.error}
          noun="managed conversations"
          onRetry={() => void (access.error ? access.refetch() : list.refetch())}
        />
      ) : null}
      {!access.isPending && !access.error && !access.allowed ? (
        <EmptyState title="Organization admin access required" />
      ) : null}
      {access.allowed && !list.error
        ? list.data?.map((conversation) => {
            const name = conversationLabel(conversation);
            return (
              <View key={conversation.id} testID={`managed-conversation-${conversation.id}`}>
                <SheetSection title={name}>
                  <Text className="text-xs text-muted-foreground">
                    {`${conversation.private ? "Private" : "Public"} ${conversation.kind === "channel" ? "channel" : "group"} · Owner: ${conversation.ownerName}`}
                  </Text>
                  <Button
                    variant="outline"
                    size="sm"
                    accessibilityLabel={`Delete ${name}`}
                    onPress={() => setSelected(conversation.id)}
                  >
                    <Text className="text-destructive">Delete</Text>
                  </Button>
                </SheetSection>
              </View>
            );
          })
        : null}
      {access.allowed && list.data?.length === 0 ? (
        <EmptyState title="No channels or group messages" />
      ) : null}
      {target && (
        <DeleteManagedConversation
          key={target.id}
          organizationId={organizationId}
          conversation={target}
          onClose={() => setSelected(undefined)}
        />
      )}
    </PanelSheet>
  );
}

function DeleteManagedConversation({
  organizationId,
  conversation,
  onClose,
}: {
  organizationId: string;
  conversation: ManagedConversation;
  onClose: () => void;
}) {
  const name = conversationLabel(conversation);
  const manage = useConversationManagement(organizationId, conversation.id);
  const impact = useDeleteImpact(organizationId, conversation.id, true);
  if (impact.error)
    return (
      <PanelSheet title={`Delete ${name}?`} onClose={onClose}>
        <ErrorState
          error={impact.error}
          noun="deletion impact"
          onRetry={() => void impact.refetch()}
        />
      </PanelSheet>
    );
  return (
    <ConfirmSheet
      title={`Delete ${name}?`}
      description={`Its messages are deleted for everyone.${impact.data?.linkedWork ? ` ${impact.data.linkedWork} readable linked records stay, without this conversation.` : ""}`}
      confirmLabel={conversation.kind === "channel" ? "Delete channel" : "Delete group"}
      destructive
      pending={manage.remove.isPending || impact.isPending}
      error={manage.remove.error}
      onCancel={onClose}
      onConfirm={() => manage.remove.mutate(undefined, { onSuccess: onClose })}
    />
  );
}
