import { threadDestinations } from "@substrate/contracts/messaging/permissions";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { conversationLabel } from "@/features/messaging/conversations/conversation-rules";
import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import { useMoveThread } from "@/features/messaging/queries/messages/use-message-mutations";
import { FormSheet } from "@/features/records/ui/sheet";
import { captureToast } from "@/lib/toast";
import { Check, Hash } from "lucide-react-native";

/** Moves a top-level message and all its replies to another channel of the workspace. */
export function MoveThreadSheet({
  organizationId,
  conversationId,
  messageId,
  onOpen,
  onClose,
}: {
  organizationId: string;
  conversationId: string;
  messageId: string;
  /** Opens the moved thread in its new channel. */
  onOpen?: (conversationId: string, messageId: string) => void;
  onClose: () => void;
}) {
  const conversations = useConversations(organizationId);
  const move = useMoveThread(organizationId, messageId);
  const [destinationId, setDestinationId] = useState<string>();
  const channels = threadDestinations(conversations.data ?? [], conversationId);
  const destination = channels.find((channel) => channel.id === destinationId);
  let empty = "No other channel";
  if (conversations.isPending) empty = "Loading channels.";
  else if (conversations.error) empty = "Couldn't load channels";
  return (
    <FormSheet
      title="Move thread to another channel"
      description="The message and all its replies move together. They keep their authors, times, reactions, and files."
      saveLabel="Move thread"
      dirty={false}
      pending={move.isPending}
      canSave={!!destination}
      error={move.error}
      onClose={onClose}
      onSave={() => {
        if (!destination) return;
        const feedback = captureToast();
        move.mutate(destination.id, {
          onSuccess: () => {
            haptic("success");
            feedback.success(`Thread moved to ${conversationLabel(destination)}`, {
              action: onOpen
                ? { label: "Open", onClick: () => onOpen(destination.id, messageId) }
                : undefined,
            });
            onClose();
          },
        });
      }}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel="Channel">
        <Text className="pb-1 text-sm font-medium">Channel</Text>
        {channels.length ? (
          channels.map((channel) => {
            const selected = channel.id === destinationId;
            return (
              <Button
                key={channel.id}
                variant="ghost"
                pressScale={false}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  haptic("selection");
                  setDestinationId(channel.id);
                }}
                className="min-h-12 justify-start gap-3 rounded-none border-b border-border px-1"
              >
                <Icon as={Hash} className="size-4 text-muted-foreground" />
                <Text className="flex-1 text-[15px] font-normal" numberOfLines={1}>
                  {conversationLabel(channel)}
                </Text>
                {selected ? <Icon as={Check} className="size-4 text-primary" /> : null}
              </Button>
            );
          })
        ) : (
          <Text className="py-3 text-sm text-muted-foreground">{empty}</Text>
        )}
        <Text className="pt-2 text-sm text-muted-foreground">
          Everyone who can read the new channel can read the thread. People who are not members
          there keep their messages but lose access to them. Channels shared with other
          organizations are not listed.
        </Text>
      </View>
    </FormSheet>
  );
}
