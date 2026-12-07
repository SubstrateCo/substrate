import { cellText } from "@substrate/contracts/tables/cells";
import type { TableColumn, TableView } from "@substrate/contracts/tables/input";

import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";

import type { ReactElement } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, View } from "react-native";

import { CheckMark } from "./check-box";
import { SwipeableRow } from "@/components/gestures/swipeable-row";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ListButton } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { DataRow, TableActor, tableRequests } from "@/features/tables/requests";
import { cn } from "@/lib/utils";
import { FlashList } from "@shopify/flash-list";
import { ArrowDown, ArrowUp, ChevronRight, Heading1, Table2, Trash2 } from "lucide-react-native";

type RowsPage = Awaited<ReturnType<typeof tableRequests.rows>>;
type RowsQuery = UseInfiniteQueryResult<InfiniteData<RowsPage, unknown>, Error>;

/** How many of a row's other cells the list shows under its title. */
const previewCells = 3;

type RowsProps = {
  query: RowsQuery;
  columns: TableColumn[];
  primaryColumnId: string | null;
  actors: readonly TableActor[];
  editable: boolean;
  header: ReactElement;
  onOpen: (row: DataRow) => void;
  onActions: (row: DataRow) => void;
  onDelete: (row: DataRow) => void;
};

function useRows(query: RowsQuery) {
  return query.data?.pages.flatMap((page) => page.rows) ?? [];
}

function Footer({ query }: { query: RowsQuery }) {
  if (query.isFetchingNextPage)
    return (
      <View className="py-4">
        <ActivityIndicator />
      </View>
    );
  if (query.error && query.data)
    return (
      <ErrorState
        compact
        error={query.error}
        noun="table rows"
        onRetry={() => void query.fetchNextPage()}
      />
    );
  return <View className="h-10" />;
}

function RowsState({ query }: { query: RowsQuery }) {
  if (query.isPending) return <LoadingRows label="Loading table rows" />;
  if (query.error && !query.data)
    return (
      <ErrorState error={query.error} noun="table rows" onRetry={() => void query.refetch()} />
    );
  return (
    <EmptyState
      icon={Table2}
      title="No rows to show"
      description="Add a row or change the filters. Rows do not require a title."
    />
  );
}

/**
 * Rows as a list: each row's title, then a few of its cells. Tap opens the row; a swipe left
 * deletes it after a confirmation; a long press offers both.
 */
export function RowList({
  query,
  columns,
  primaryColumnId,
  actors,
  editable,
  header,
  onOpen,
  onActions,
  onDelete,
}: RowsProps) {
  const rows = useRows(query);
  const pull = usePullRefresh(query.refetch);
  const preview = columns.filter((column) => column.id !== primaryColumnId).slice(0, previewCells);
  return (
    <FlashList
      data={rows}
      keyExtractor={(row) => row.entityId}
      ListHeaderComponent={header}
      ListEmptyComponent={<RowsState query={query} />}
      ListFooterComponent={<Footer query={query} />}
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
      }}
      refreshControl={<RefreshControl {...pull} />}
      renderItem={({ item }) => (
        <SwipeableRow
          swipeLeft={
            editable
              ? { label: "Delete row", icon: Trash2, onCommit: () => onDelete(item) }
              : undefined
          }
        >
          <ListButton
            accessibilityLabel={item.title}
            accessibilityHint="Opens the row"
            onPress={() => onOpen(item)}
            onLongPress={() => {
              haptic("longPress");
              onActions(item);
            }}
            className="min-h-11 gap-3 border-b border-border px-4 py-2"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-sm" numberOfLines={1}>
                {item.title}
              </Text>
              {preview.map((column) => (
                <Text key={column.id} className="text-xs text-muted-foreground" numberOfLines={1}>
                  {column.name}: {cellText(column, item.values[column.id], actors)}
                </Text>
              ))}
            </View>
            <Icon as={ChevronRight} className="text-muted-foreground" />
          </ListButton>
        </SwipeableRow>
      )}
    />
  );
}

const cellWidth = 160;

/**
 * Rows as a compact grid that scrolls sideways, as the web table: tap a cell to edit it, tap a
 * column header to sort by it, and tap a row's title to open the row.
 */
export function RowGrid({
  query,
  columns,
  primaryColumnId,
  actors,
  editable,
  header,
  sort,
  onSort,
  onOpen,
  onActions,
  onEditCell,
  onToggle,
}: RowsProps & {
  sort: TableView["sort"];
  onSort: (sort: TableView["sort"]) => void;
  onEditCell: (row: DataRow, column: TableColumn) => void;
  onToggle: (row: DataRow, column: TableColumn) => void;
}) {
  const rows = useRows(query);
  const pull = usePullRefresh(query.refetch);
  const width = cellWidth * (columns.length + 1);
  const nextSort = (column: TableColumn): TableView["sort"] => {
    if (sort?.fieldId !== column.id) return { fieldId: column.id, direction: "asc" };
    return sort.direction === "asc" ? { fieldId: column.id, direction: "desc" } : null;
  };
  return (
    <FlashList
      data={[]}
      renderItem={null}
      ListHeaderComponent={header}
      ListFooterComponent={
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ width }}>
            <View className="flex-row border-b border-border bg-muted/40">
              <GridCell header>
                <Text className="text-xs font-medium text-muted-foreground">Row</Text>
              </GridCell>
              {columns.map((column) => {
                const sorted = sort?.fieldId === column.id ? sort.direction : null;
                const label = `${column.name}${column.id === primaryColumnId ? " (row title)" : ""}`;
                return (
                  <GridCell
                    key={column.id}
                    header
                    accessibilityLabel={`Sort by ${label}`}
                    // The server does not sort record cells.
                    onPress={column.type === "record" ? undefined : () => onSort(nextSort(column))}
                  >
                    {column.id === primaryColumnId ? (
                      <Icon as={Heading1} className="text-muted-foreground" />
                    ) : null}
                    <Text
                      className="shrink text-xs font-medium text-muted-foreground"
                      numberOfLines={1}
                    >
                      {column.name}
                    </Text>
                    {sorted ? (
                      <Icon
                        as={sorted === "asc" ? ArrowUp : ArrowDown}
                        className="text-muted-foreground"
                      />
                    ) : null}
                  </GridCell>
                );
              })}
            </View>
            {rows.length === 0 ? (
              <View className="w-screen">
                <RowsState query={query} />
              </View>
            ) : null}
            {rows.map((row) => (
              <View key={row.entityId} className="flex-row border-b border-border">
                <GridCell
                  accessibilityLabel={`Open ${row.title}`}
                  onPress={() => onOpen(row)}
                  onLongPress={() => onActions(row)}
                >
                  <Text className="shrink text-sm text-primary" numberOfLines={1}>
                    {row.title}
                  </Text>
                </GridCell>
                {columns.map((column) => {
                  const text = cellText(column, row.values[column.id], actors);
                  const empty = row.values[column.id] === undefined;
                  if (column.type === "checkbox")
                    return (
                      <GridCell
                        key={column.id}
                        accessibilityLabel={`${column.name}: ${text}`}
                        onPress={editable ? () => onToggle(row, column) : undefined}
                      >
                        <CheckMark checked={row.values[column.id] === true} />
                      </GridCell>
                    );
                  return (
                    <GridCell
                      key={column.id}
                      accessibilityLabel={`Edit ${column.name}: ${text}`}
                      onPress={editable ? () => onEditCell(row, column) : undefined}
                    >
                      <Text
                        className={cn(
                          "shrink text-sm",
                          empty && "text-muted-foreground",
                          column.type === "number" && "ml-auto",
                        )}
                        numberOfLines={1}
                      >
                        {text}
                      </Text>
                    </GridCell>
                  );
                })}
              </View>
            ))}
            <Footer query={query} />
          </View>
        </ScrollView>
      }
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
      }}
      refreshControl={<RefreshControl {...pull} />}
    />
  );
}

function GridCell({
  header = false,
  accessibilityLabel,
  onPress,
  onLongPress,
  children,
}: {
  header?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  children: ReactElement | (ReactElement | null)[];
}) {
  const frame = cn(
    "w-40 flex-row items-center gap-1 border-r border-border px-2",
    header ? "h-8" : "h-10",
  );
  if (!onPress) return <View className={frame}>{children}</View>;
  return (
    <ListButton
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      className={frame}
    >
      {children}
    </ListButton>
  );
}
