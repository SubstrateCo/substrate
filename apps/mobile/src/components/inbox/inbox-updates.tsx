import { updateStatusOptions, updateTypeOptions } from "@substrate/contracts/notifications/inbox";

import { useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, View } from "react-native";

import { UpdateRow } from "./update-row";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import type { InboxLink } from "@/features/inbox/links";
import type { NotificationGroup } from "@/features/inbox/requests";
import type {
  UpdateStatus,
  UpdateType,
  useUpdateReads,
  useUpdatesFeed,
} from "@/features/inbox/updates";
import { dayLabel } from "@/features/messaging/format";
import { isAccessError } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { useTheme } from "@/theme/provider";
import { CheckCheck, Inbox } from "lucide-react-native";

type Feed = ReturnType<typeof useUpdatesFeed>;
type Reads = ReturnType<typeof useUpdateReads>;

/** The filters under the tabs: status and Read all on one row, the types scrolling below. */
export function UpdateFilters({ feed, reads }: { feed: Feed; reads: Reads }) {
  return (
    <View className="gap-2 border-b border-border px-4 py-2">
      <View className="flex-row items-center gap-2">
        <View className="w-64">
          <SegmentedControl<UpdateStatus>
            accessibilityLabel="Update status"
            value={feed.status}
            options={updateStatusOptions}
            onValueChange={feed.setStatus}
          />
        </View>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          accessibilityLabel="Mark all as read"
          disabled={reads.readAll.pending || !feed.hasUnread}
          onPress={reads.readAll.run}
        >
          <Icon as={CheckCheck} />
          <Text>Read all</Text>
        </Button>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-4">
        <View className="px-4">
          <SegmentedControl<UpdateType>
            accessibilityLabel="Update type"
            value={feed.type}
            options={updateTypeOptions}
            onValueChange={feed.setType}
          />
        </View>
      </ScrollView>
    </View>
  );
}

/** Updates grouped by day, newest first, with Show older for the next page. */
export function InboxUpdates({
  scope,
  feed,
  reads,
  onOpen,
}: {
  scope: QueryScope;
  feed: Feed;
  reads: Reads;
  onOpen: (group: NotificationGroup, link: InboxLink) => void;
}) {
  const { colors } = useTheme();
  const [pulling, setPulling] = useState(false);
  const query = feed.feed;
  const items = [...feed.groups.values()];
  const refresh = async () => {
    setPulling(true);
    await query.refetch().finally(() => setPulling(false));
  };
  let body;
  if (query.isPending) body = <LoadingRows label="Loading updates" />;
  else if (query.error && !items.length)
    body = isAccessError(query.error) ? (
      <EmptyState
        title="Updates unavailable"
        description="Check that you still have access to this workspace."
      />
    ) : (
      <ErrorState error={query.error} noun="updates" onRetry={() => void query.refetch()} />
    );
  else if (!items.length) {
    let title = "No updates yet";
    let description: string | undefined;
    if (feed.filtered) {
      title = feed.unreadOnly ? "You’re all caught up" : "No matching updates";
      description = feed.unreadOnly
        ? "Nothing new to read. Pending actions stay in Focus."
        : "Try another filter to see more activity.";
    }
    body = (
      <EmptyState
        icon={Inbox}
        title={title}
        description={description}
        action={
          feed.filtered ? (
            <Button variant="outline" size="sm" className="mt-2" onPress={feed.showAll}>
              <Text>Show all updates</Text>
            </Button>
          ) : null
        }
      />
    );
  } else {
    const days = new Map<string, NotificationGroup[]>();
    for (const item of items) {
      const day = dayLabel(item.createdAt);
      days.set(day, [...(days.get(day) ?? []), item]);
    }
    body = (
      <View className="gap-6 py-3">
        {[...days].map(([day, rows]) => (
          <View key={day} className="gap-1">
            <Text className="px-4 text-xs font-medium text-muted-foreground" role="heading">
              {day}
            </Text>
            <View className="gap-px px-1">
              {rows.map((item) => (
                <UpdateRow
                  key={item.groupKey}
                  item={item}
                  scope={scope}
                  pending={reads.pending}
                  onOpen={(link) => onOpen(item, link)}
                  onRead={(read) => reads.mark(item, read)}
                />
              ))}
            </View>
          </View>
        ))}
        {query.hasNextPage ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-center"
            disabled={query.isFetchingNextPage}
            accessibilityState={{ busy: query.isFetchingNextPage }}
            onPress={() => {
              if (!query.isFetching) void query.fetchNextPage();
            }}
          >
            {query.isFetchingNextPage ? <ActivityIndicator size="small" /> : null}
            <Text>Show older</Text>
          </Button>
        ) : null}
      </View>
    );
  }
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="pb-6"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => void refresh()}
          tintColor={colors["muted-foreground"]}
          colors={[colors.primary]}
          progressBackgroundColor={colors.card}
        />
      }
    >
      {body}
    </ScrollView>
  );
}
