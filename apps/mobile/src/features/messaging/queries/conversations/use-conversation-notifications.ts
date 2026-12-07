import { conversationLevel } from "@substrate/contracts/notifications/alerts";
import { muteState, muteUntil, type MuteChoice } from "@substrate/contracts/notifications/mute";
import {
  defaultWorkspaceNotificationPreferences,
  type NotificationLevel,
} from "@substrate/contracts/notifications/preferences";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  getConversationNotificationPreferences,
  getWorkspaceNotificationPreferences,
  updateConversationNotificationPreferences,
} from "../../api/notifications";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import type { Conversation } from "../../types";

/**
 * A conversation's own notification level and mute, with the level it falls back to. It reads
 * only while `enabled`, as when a menu that shows it opens.
 */
export function useConversationNotifications(
  organizationId: string,
  conversation: Pick<Conversation, "id" | "kind" | "joined">,
  enabled: boolean,
) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  const target = { organizationId, conversationId: conversation.id };
  const key = messagingKeys.conversationNotifications(scope, conversation.id);
  const member = conversation.joined;
  const own = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      getConversationNotificationPreferences(
        { organizationId: scope.organizationId, conversationId: conversation.id },
        signal,
      ),
    enabled: member && enabled,
    retry: false,
  });
  const workspace = useQuery({
    queryKey: messagingKeys.workspaceNotifications(scope),
    queryFn: ({ signal }) =>
      getWorkspaceNotificationPreferences({ organizationId: scope.organizationId }, signal),
    enabled: member && enabled && conversation.kind === "channel",
    retry: false,
  });
  const update = useMutation({
    mutationFn: (change: { level?: NotificationLevel | null; mutedUntil?: string | null }) =>
      updateConversationNotificationPreferences({ ...target, ...change }),
    onSuccess: (next) => client.setQueryData(key, next),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const channels = workspace.data?.channels ?? defaultWorkspaceNotificationPreferences.channels;
  return {
    member,
    defaultLevel: conversationLevel(conversation.kind, null, channels),
    level: own.data?.level,
    mute: own.data ? muteState(own.data.mutedUntil) : undefined,
    loading: own.isPending,
    error: own.error,
    pending: update.isPending,
    setLevel: (level: NotificationLevel | null, onError: (error: Error) => void) =>
      update.mutate({ level }, { onError }),
    setMute: (choice: MuteChoice, onError: (error: Error) => void) =>
      update.mutate({ mutedUntil: muteUntil(choice) }, { onError }),
  };
}
