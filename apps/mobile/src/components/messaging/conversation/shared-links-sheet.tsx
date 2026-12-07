import type { RecognizedUrl } from "@substrate/contracts/urls";

import { useInfiniteQuery } from "@tanstack/react-query";

import { Linking, View } from "react-native";

import {
  BottomSheet,
  BottomSheetFlatList,
  BottomSheetHeader,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { listConversationLinks } from "@/features/messaging/api/messages";
import { dayLabel, messageTime } from "@/features/messaging/format";
import { messagingKeys } from "@/features/messaging/keys";
import { useMessagingScope } from "@/features/messaging/scope";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import * as Clipboard from "expo-clipboard";
import { Copy, FileText, Globe, Link2, PenTool, Play, Video } from "lucide-react-native";

function linkIcon(link: RecognizedUrl) {
  if (link.kind === "document") return FileText;
  if (link.kind === "design") return PenTool;
  if (link.kind === "video") return Play;
  if (link.kind === "meeting") return Video;
  if (link.kind === "issue") return Link2;
  return Globe;
}

const title = "Shared links";

/** The links shared in a conversation's messages and replies, newest first. */
export function SharedLinksSheet({
  organizationId,
  conversationId,
  onMessage,
  onClose,
}: {
  organizationId: string;
  conversationId: string;
  /** Opens the message that shared a link. */
  onMessage: (messageId: string, threadId: string | null) => void;
  onClose: () => void;
}) {
  const scope = useMessagingScope(organizationId);
  const query = useInfiniteQuery({
    queryKey: messagingKeys.links(scope, conversationId),
    // SAFETY: the first page has no cursor; later cursors are message IDs.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      listConversationLinks(
        {
          organizationId: scope.organizationId,
          conversationId,
          ...(pageParam && { beforeMessageId: pageParam }),
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <BottomSheet onClose={onClose} snapPoints={["88%"]} testID="shared-links">
      <BottomSheetHeader className="border-b border-border">
        <BottomSheetTitle>{title}</BottomSheetTitle>
      </BottomSheetHeader>
      {query.isPending ? <LoadingRows rows={3} label="Loading links" /> : null}
      {query.error && !query.data ? (
        <ErrorState error={query.error} noun="links" onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <BottomSheetFlatList
          className="flex-1"
          data={items}
          keyExtractor={(item: (typeof items)[number]) => item.messageId}
          contentContainerClassName="gap-4 p-4"
          onEndReached={() =>
            query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()
          }
          ListEmptyComponent={
            <EmptyState
              icon={Link2}
              title="No shared links yet"
              description="Links shared in messages and replies appear here."
            />
          }
          renderItem={({ item }: { item: (typeof items)[number] }) => (
            <View className="gap-1">
              <View className="flex-row flex-wrap items-center gap-x-2">
                <Text className="text-xs text-muted-foreground">{item.authorName}</Text>
                <Text className="text-xs text-muted-foreground">
                  {`${dayLabel(item.createdAt)} ${messageTime(item.createdAt)}`}
                </Text>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-9 px-2"
                  onPress={() => onMessage(item.messageId, item.threadId)}
                >
                  <Text className="text-xs">
                    {item.threadId ? "Jump to reply" : "Jump to message"}
                  </Text>
                </Button>
              </View>
              {item.links.map((link) => (
                <View key={link.href} className="min-h-12 flex-row items-center gap-3">
                  <Icon as={linkIcon(link)} className="size-4 text-muted-foreground" />
                  <Button
                    variant="ghost"
                    accessibilityRole="link"
                    className="min-w-0 flex-1 flex-col items-start justify-center gap-0 px-0 py-1"
                    onPress={() => void Linking.openURL(link.href).catch(() => undefined)}
                  >
                    <Text className="text-sm font-medium text-primary" numberOfLines={1}>
                      {link.title}
                    </Text>
                    <Text className="text-xs font-normal text-muted-foreground" numberOfLines={1}>
                      {link.site === link.hostname
                        ? link.hostname
                        : `${link.site} · ${link.hostname}`}
                    </Text>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    accessibilityLabel="Copy link"
                    onPress={() => {
                      haptic("selection");
                      const feedback = captureToast();
                      void Clipboard.setStringAsync(link.href).then(
                        () => feedback.success("Link copied"),
                        () => feedback.error("Couldn't copy link"),
                      );
                    }}
                  >
                    <Icon as={Copy} className="size-4 text-muted-foreground" />
                  </Button>
                </View>
              ))}
            </View>
          )}
        />
      ) : null}
    </BottomSheet>
  );
}
