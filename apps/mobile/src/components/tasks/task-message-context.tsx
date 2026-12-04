import { useQuery } from "@tanstack/react-query";

import { RelatedMessageRow } from "@/components/crm/records/record-discussions";
import { recordRequests } from "@/features/records/requests";
import { DetailSection } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import { queryKeys, type QueryScope } from "@/queries/keys";

export function TaskMessageContext({
  scope,
  entityId,
  onOpenConversation,
}: {
  scope: QueryScope;
  entityId: string;
  onOpenConversation?: (conversationId: string, messageId?: string) => void;
}) {
  const query = useQuery({
    queryKey: [...queryKeys.detail(scope, "tasks", entityId), "related-messages"],
    queryFn: ({ signal }) =>
      recordRequests.relatedMessages(
        { organizationId: scope.organizationId, entityId },
        { signal },
      ),
    retry: false,
  });
  const rows = query.error ? [] : (query.data ?? []);
  return (
    <DetailSection title="Related messages" count={rows.length || undefined}>
      <SectionQuery
        pending={query.isPending}
        error={query.error}
        noun="related messages"
        onRetry={() => void query.refetch()}
        emptyText={rows.length ? null : "No messages you can read reference this record."}
      >
        {rows.map((row) => (
          <RelatedMessageRow
            key={`${row.messageId}:${row.purpose}`}
            row={row}
            onOpenConversation={onOpenConversation}
          />
        ))}
      </SectionQuery>
    </DetailSection>
  );
}
