import { orderActivity, recordActivityText } from "@substrate/contracts/activity";

import { useInfiniteQuery } from "@tanstack/react-query";

import { View } from "react-native";

import { AgentFace } from "@/components/messaging/shared/agent-face";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { formatDateTime } from "@/features/records/format";
import { recordQueries } from "@/features/records/queries";
import { DetailSection } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { History } from "lucide-react-native";

export function RecordActivity({ scope, entityId }: { scope: QueryScope; entityId: string }) {
  const query = useInfiniteQuery(recordQueries.activity(scope, entityId));
  const items = orderActivity(query.data?.pages.flatMap((page) => page.items) ?? []);
  return (
    <DetailSection title="Activity">
      <SectionQuery
        pending={query.isPending}
        error={query.data ? null : query.error}
        noun="activity"
        onRetry={() => void query.refetch()}
        emptyText={items.length ? null : "No activity yet."}
      >
        <View className="py-1">
          {items.map((item) => (
            <View key={item.id} className="flex-row gap-3 px-4 py-2">
              {item.actor.type === "agent" ? (
                <AgentFace
                  name={item.actor.displayName}
                  code={item.actor.avatar ?? null}
                  size="sm"
                />
              ) : (
                <Icon as={History} className="mt-0.5 size-3.5 text-muted-foreground" />
              )}
              <View className="flex-1">
                <Text className="text-sm">
                  <Text className="text-sm font-medium">{item.actor.displayName}</Text>{" "}
                  {recordActivityText(item)}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {formatDateTime(item.createdAt)}
                </Text>
              </View>
            </View>
          ))}
          {query.hasNextPage ? (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={query.isFetchingNextPage}
              onPress={() => void query.fetchNextPage()}
            >
              <Text>{query.isFetchingNextPage ? "Loading…" : "Show older"}</Text>
            </Button>
          ) : null}
        </View>
      </SectionQuery>
    </DetailSection>
  );
}
