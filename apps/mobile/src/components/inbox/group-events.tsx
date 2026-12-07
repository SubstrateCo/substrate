import { notificationActor, showsNotification } from "@substrate/contracts/notifications/inbox";

import { useInfiniteQuery } from "@tanstack/react-query";

import { View } from "react-native";

import { ActorAvatar } from "./actor-avatar";
import { Button } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { inboxQueries } from "@/features/inbox/queries";
import type { NotificationEvent } from "@/features/inbox/requests";
import { shortAgo } from "@/features/inbox/time";
import { isAccessError } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";

/** Every event of a grouped update, newest first, 20 at a time. */
export function GroupEvents({
  scope,
  groupKey,
  onOpen,
}: {
  scope: QueryScope;
  groupKey: string;
  onOpen: (event: NotificationEvent) => void;
}) {
  const events = useInfiniteQuery(inboxQueries.events(scope, groupKey));
  const apps = useWorkspaceApps(scope);
  const items = (events.data?.pages ?? []).flatMap((page) =>
    page.items.filter((item) => showsNotification(item, apps.enabled)),
  );
  if (events.isPending) return <LoadingRows rows={2} label="Loading events" />;
  if (events.error && !items.length) {
    if (isAccessError(events.error))
      return (
        <EmptyState
          title="Events unavailable"
          description="You may no longer have access to this activity."
        />
      );
    return (
      <ErrorState
        compact
        error={events.error}
        noun="events"
        onRetry={() =>
          void (events.isFetchNextPageError ? events.fetchNextPage() : events.refetch())
        }
      />
    );
  }
  if (!items.length) return <EmptyState title="No events available" />;
  return (
    <View className="gap-px pb-2">
      {items.map((item) => (
        <Pressable
          key={item.id}
          role="link"
          pressScale={false}
          onPress={() => onOpen(item)}
          accessibilityLabel={`${item.actorName ?? "Someone"}, ${item.excerpt || item.title}`}
          className="flex-row items-start gap-2 rounded-lg px-2.5 py-2 active:bg-row-hover"
        >
          <ActorAvatar actor={notificationActor(item)} size="sm" />
          <View className="min-w-0 flex-1">
            <View className="flex-row flex-wrap items-center gap-x-2">
              <Text className="text-xs text-muted-foreground">{item.actorName}</Text>
              <Text className="text-xs text-muted-foreground">{shortAgo(item.createdAt)}</Text>
            </View>
            <Text className="text-sm leading-relaxed">{item.excerpt || item.title}</Text>
          </View>
        </Pressable>
      ))}
      {events.hasNextPage ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={events.isFetchingNextPage}
          onPress={() => {
            if (!events.isFetching) void events.fetchNextPage();
          }}
        >
          <Text>{events.isFetchingNextPage ? "Loading." : "Show older events"}</Text>
        </Button>
      ) : null}
    </View>
  );
}
