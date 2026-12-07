import { Fragment, useRef } from "react";
import { View } from "react-native";

import {
  BottomSheet,
  BottomSheetScrollView,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useQuickReactions } from "@/features/preferences";
import { SmilePlus, type LucideIcon } from "lucide-react-native";

export type MessageAction = {
  label: string;
  icon: LucideIcon;
  destructive?: boolean;
  onPress: () => void;
};

/**
 * The touch actions of a message, as the web phone layout's sheet: quick reactions and the emoji
 * picker on top, then the actions in groups. The sheet slides away before the chosen action runs,
 * so a dialog it opens never fights the closing sheet.
 */
export function MessageActionsSheet({
  canReact,
  reacted,
  actions,
  onReact,
  onMoreReactions,
  onClose,
}: {
  canReact: boolean;
  reacted: ReadonlySet<string>;
  actions: MessageAction[][];
  onReact: (emoji: string) => void;
  onMoreReactions: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const quickReactions = useQuickReactions();
  const run = (action: () => void) => {
    haptic("selection");
    sheet.current?.close(action);
  };
  const groups = actions.filter((group) => group.length);
  return (
    <BottomSheet ref={sheet} onClose={onClose} testID="message-actions">
      {canReact ? (
        <View
          accessibilityRole="toolbar"
          accessibilityLabel="Reactions"
          className="flex-row items-center gap-1 border-b border-border px-3 pb-3"
        >
          {quickReactions.map(({ emoji, name }) => {
            const selected = reacted.has(emoji);
            return (
              <Button
                key={emoji}
                variant="ghost"
                size="icon-lg"
                className="size-11"
                accessibilityLabel={selected ? `Remove ${name} reaction` : `React with ${name}`}
                accessibilityState={{ selected }}
                onPress={() => run(() => onReact(emoji))}
              >
                <Text className="text-2xl leading-none">{emoji}</Text>
              </Button>
            );
          })}
          <Button
            variant="ghost"
            size="icon-lg"
            className="size-11"
            accessibilityLabel="React to message"
            onPress={() => run(onMoreReactions)}
          >
            <Icon as={SmilePlus} />
          </Button>
        </View>
      ) : null}
      <BottomSheetScrollView className="shrink" contentContainerClassName="px-2 pb-2 pt-2">
        {groups.map((group, index) => (
          <Fragment key={group[0]!.label}>
            {index > 0 ? <View className="my-1 h-px bg-border" /> : null}
            {group.map((action) => (
              <Button
                key={action.label}
                variant={action.destructive ? "destructive-ghost" : "property"}
                size="selection"
                className="w-full justify-start"
                onPress={() => run(action.onPress)}
              >
                <Icon as={action.icon} />
                <Text>{action.label}</Text>
              </Button>
            ))}
          </Fragment>
        ))}
      </BottomSheetScrollView>
    </BottomSheet>
  );
}
