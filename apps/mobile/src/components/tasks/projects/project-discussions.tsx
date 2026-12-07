import { useQuery } from "@tanstack/react-query";

import { FlatList, RefreshControl } from "react-native";

import { RelatedMessageRow } from "@/components/crm/records/record-discussions";
import { crmQueries } from "@/features/records/crm/crm-queries";
import { formatDateTime } from "@/features/records/format";
import type { OnOpenConversation } from "@/features/records/types";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { QueryScope } from "@/queries/keys";
import { MessagesSquare } from "lucide-react-native";

/** The project's Discussions tab: messages you can read that discuss or link to the project. */
export function ProjectDiscussions({
  scope,
  entityId,
  onOpenConversation,
}: {
  scope: QueryScope;
  entityId: string;
  onOpenConversation?: OnOpenConversation;
}) {
  const query = useQuery(crmQueries.relatedMessages(scope, entityId));
  const pull = usePullRefresh(() => query.refetch());
  if (query.isPending) return <LoadingRows label="Loading discussions" />;
  if (query.isError && !query.data)
    return (
      <ErrorState error={query.error} noun="discussions" onRetry={() => void query.refetch()} />
    );
  const rows = query.data.toReversed();
  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => `${row.messageId}:${row.purpose}`}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      ListEmptyComponent={
        <EmptyState
          icon={MessagesSquare}
          title="No discussions yet"
          description="Messages linked to this record appear here when you can read them."
        />
      }
      renderItem={({ item }) => (
        <RelatedMessageRow
          row={item}
          detail={formatDateTime(item.createdAt)}
          onOpenConversation={onOpenConversation}
        />
      )}
    />
  );
}
