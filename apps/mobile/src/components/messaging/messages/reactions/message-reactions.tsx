import type { ReactNode } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { MessageReaction } from "@/features/messaging/types";

/**
 * The web message's reaction row: `reaction` chips at `xs`, with the thread's replies link at the
 * end of the same wrapping row. A long press on a chip shows who reacted, as the web hover card.
 */
export function MessageReactions({
  reactions,
  disabled,
  onToggle,
  onShowPeople,
  replies,
}: {
  reactions: MessageReaction[];
  disabled: boolean;
  onToggle: (emoji: string) => void;
  onShowPeople: (emoji: string) => void;
  /** The thread's replies link, which follows the reactions. */
  replies?: ReactNode;
}) {
  if (!reactions.length && !replies) return null;
  return (
    <View className="mt-1 flex-row flex-wrap items-center gap-1">
      {reactions.map((reaction) => {
        const label = `${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}`;
        return (
          <Button
            key={reaction.emoji}
            variant="reaction"
            size="xs"
            accessibilityLabel={label}
            accessibilityHint={
              disabled
                ? "Double tap to see who reacted."
                : "Double tap to toggle. Long press to see who reacted."
            }
            accessibilityState={{ selected: reaction.reacted }}
            onPress={() => (disabled ? onShowPeople(reaction.emoji) : onToggle(reaction.emoji))}
            onLongPress={() => onShowPeople(reaction.emoji)}
          >
            <Text className="tabular-nums">{`${reaction.emoji} ${reaction.count}`}</Text>
          </Button>
        );
      })}
      {replies}
    </View>
  );
}
