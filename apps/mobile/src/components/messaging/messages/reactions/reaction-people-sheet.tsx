import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AgentFace } from "../../shared/agent-face";
import { PersonAvatar } from "../../shared/person-avatar";
import {
  BottomSheet,
  BottomSheetFlatList,
  BottomSheetHeader,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Text } from "@/components/ui/text";
import { useReactionPeople } from "@/features/messaging/queries/messages/use-message-mutations";
import type { MessageReaction } from "@/features/messaging/types";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { cn } from "@/lib/utils";

const title = "Reactions";

/** Who reacted to a message: everyone, or the people behind one emoji. */
export function ReactionPeopleSheet({
  organizationId,
  messageId,
  reactions,
  initialEmoji,
  onClose,
}: {
  organizationId: string;
  messageId: string;
  reactions: MessageReaction[];
  /** An emoji to open on, or "" for every reaction. */
  initialEmoji: string;
  onClose: () => void;
}) {
  const [emoji, setEmoji] = useState(initialEmoji);
  const people = useReactionPeople(organizationId, messageId, emoji);
  const rows = people.data?.pages.flatMap((page) => page.items) ?? [];
  const tabs: { value: string; label: string; count?: number }[] = [
    { value: "", label: "All" },
    ...reactions.map((reaction) => ({
      value: reaction.emoji,
      label: reaction.emoji,
      count: reaction.count,
    })),
  ];
  return (
    <BottomSheet onClose={onClose} snapPoints={["60%", "88%"]}>
      <BottomSheetHeader className="border-b border-border pb-2">
        <BottomSheetTitle>{title}</BottomSheetTitle>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          accessibilityLabel="Filter reactions"
          contentContainerClassName="gap-1 pt-1"
        >
          {tabs.map((tab) => {
            const selected = tab.value === emoji;
            return (
              <Button
                key={tab.value || "all"}
                variant="ghost"
                size="sm"
                role="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={tab.count ? `${tab.label}, ${tab.count}` : tab.label}
                className={cn("rounded-full px-3", selected && "bg-accent")}
                onPress={() => {
                  haptic("selection");
                  setEmoji(tab.value);
                }}
              >
                <Text className="text-sm">{tab.label}</Text>
                {tab.count ? (
                  <Text className="text-sm text-muted-foreground">{String(tab.count)}</Text>
                ) : null}
              </Button>
            );
          })}
        </ScrollView>
      </BottomSheetHeader>
      {people.isPending ? <LoadingRows rows={2} label="Loading reactions" /> : null}
      {people.error && !people.data ? (
        <ErrorState error={people.error} noun="reactions" onRetry={() => void people.refetch()} />
      ) : null}
      <BottomSheetFlatList
        className="flex-1"
        data={rows}
        keyExtractor={(row: (typeof rows)[number]) => row.actorId}
        accessibilityLabel="People who reacted"
        ListEmptyComponent={
          people.data ? (
            <Text className="p-6 text-center text-sm text-muted-foreground">No reactions yet</Text>
          ) : null
        }
        renderItem={({ item }: { item: (typeof rows)[number] }) => (
          <View className="min-h-12 flex-row items-center gap-3 px-5">
            {item.type === "agent" ? (
              <AgentFace name={item.name} code={item.avatar} size="sm" />
            ) : (
              <PersonAvatar name={item.name} image={item.image} size="sm" />
            )}
            <Text className="flex-1 text-[15px]" numberOfLines={1}>
              {item.self ? "You" : item.name}
            </Text>
            {item.type === "agent" ? (
              <Text className="text-xs text-muted-foreground">Agent</Text>
            ) : null}
            {!emoji ? (
              <Text className="max-w-[50%] text-right" accessibilityLabel="Reactions">
                {item.emojis.join(" ")}
              </Text>
            ) : null}
          </View>
        )}
        ListFooterComponent={
          people.hasNextPage ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={people.isFetchingNextPage}
              onPress={() => void people.fetchNextPage({ cancelRefetch: false })}
            >
              <Text>{people.isFetchingNextPage ? "Loading." : "Load more"}</Text>
            </Button>
          ) : null
        }
      />
    </BottomSheet>
  );
}
