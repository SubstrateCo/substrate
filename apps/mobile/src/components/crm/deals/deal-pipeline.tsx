import { crmBoardLimit } from "@substrate/contracts/crm/input";

import { useQuery } from "@tanstack/react-query";

import { RefreshControl, ScrollView, useWindowDimensions, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { formatMoney } from "@/features/records/format";
import { recordQueries } from "@/features/records/queries";
import type { OnOpenRecord } from "@/features/records/types";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { QueryScope } from "@/queries/keys";
import { Handshake, Plus } from "lucide-react-native";

const gap = 12;

/**
 * Open deals by stage, as the web pipeline board, one column per page with snapping. The board
 * reads every open deal up to its limit at once, so stages never page separately.
 */
export function DealPipeline({
  scope,
  search,
  onOpenRecord,
  onCreate,
}: {
  scope: QueryScope;
  search: string;
  onOpenRecord: OnOpenRecord;
  onCreate?: () => void;
}) {
  const { width } = useWindowDimensions();
  const column = Math.min(Math.round(width * 0.84), 340);
  const stages = useQuery(recordQueries.pipeline(scope));
  const board = useQuery(recordQueries.board(scope, search));
  const pull = usePullRefresh(() => board.refetch());
  if (stages.isPending || board.isPending) return <LoadingRows label="Loading deals" />;
  if (stages.error || board.error)
    return (
      <ErrorState
        error={stages.error ?? board.error}
        noun="deals"
        onRetry={() => {
          void stages.refetch();
          void board.refetch();
        }}
      />
    );
  const deals = board.data.deals;
  if (!deals.length)
    return (
      <EmptyState
        icon={Handshake}
        title="No open deals"
        action={
          onCreate ? (
            <Button onPress={onCreate}>
              <Icon as={Plus} className="size-4 text-primary-foreground" />
              <Text>New deal</Text>
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <View className="flex-1">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={column + gap}
        decelerationRate="fast"
        disableIntervalMomentum
        contentContainerStyle={{ padding: gap, gap }}
        accessibilityLabel="Deals pipeline"
      >
        {stages.data
          .filter((stage) => !stage.retired)
          .map((stage) => {
            const rows = deals.filter((deal) => deal.stageId === stage.id);
            return (
              <View
                key={stage.id}
                style={{ width: column }}
                accessibilityLabel={`${stage.name} deals, ${rows.length}`}
                className="flex-1 overflow-hidden rounded-xl border border-border bg-inset"
              >
                <View className="h-10 flex-row items-center gap-1.5 px-3">
                  <Text className="shrink text-sm font-medium" accessibilityRole="header">
                    {stage.name}
                  </Text>
                  <Text className="text-sm tabular-nums text-muted-foreground">{rows.length}</Text>
                </View>
                <ScrollView
                  nestedScrollEnabled
                  contentContainerClassName="gap-2 px-2 pb-2"
                  refreshControl={
                    <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
                  }
                >
                  {rows.length ? (
                    rows.map((deal) => (
                      <Pressable
                        key={deal.entityId}
                        accessibilityLabel={deal.title}
                        onPress={() => onOpenRecord({ kind: "deal", id: deal.entityId })}
                        className="gap-1 rounded-lg border border-border bg-card p-3"
                      >
                        <Text className="text-sm">{deal.title}</Text>
                        <Text className="text-xs tabular-nums text-muted-foreground">
                          {deal.amount === null
                            ? "Amount not set"
                            : formatMoney(deal.amount, deal.currency)}
                        </Text>
                      </Pressable>
                    ))
                  ) : (
                    <Text className="px-2 py-6 text-center text-xs text-muted-foreground">
                      No deals in this stage
                    </Text>
                  )}
                </ScrollView>
              </View>
            );
          })}
      </ScrollView>
      {board.data.truncated ? (
        <Text className="px-4 pb-3 text-sm text-muted-foreground">
          The board shows the first {crmBoardLimit.toLocaleString()} open deals. Search or use the
          list to find others.
        </Text>
      ) : null}
    </View>
  );
}
