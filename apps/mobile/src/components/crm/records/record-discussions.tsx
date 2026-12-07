import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { Icon } from "@/components/ui/icon";
import { crmQueries } from "@/features/records/crm/crm-queries";
import { formatDateTime } from "@/features/records/format";
import type { recordRequests } from "@/features/records/requests";
import type { OnOpenConversation } from "@/features/records/types";
import { DetailSection, Row } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { MessageSquare } from "lucide-react-native";

const purposeLabels = {
  source: "Source",
  mention: "Mention",
  association: "Linked",
  discussion: "Discussion",
} as const;

type RelatedMessage = Awaited<ReturnType<typeof recordRequests.relatedMessages>>[number];

/** Messages you can read that link to the record, as the web "Related discussions" section. */
export function RecordDiscussions({
  scope,
  entityId,
  label = "Related discussions",
  emptyTitle = "No linked discussions",
  onOpenConversation,
}: {
  scope: QueryScope;
  entityId: string;
  label?: string;
  emptyTitle?: string;
  onOpenConversation?: OnOpenConversation;
}) {
  const query = useQuery(crmQueries.relatedMessages(scope, entityId));
  const rows = query.data ?? [];
  return (
    <DetailSection title={label} count={rows.length || undefined}>
      <SectionQuery
        pending={query.isPending}
        error={query.error}
        noun="discussions"
        onRetry={() => void query.refetch()}
        emptyText={rows.length ? null : emptyTitle}
      >
        {rows.map((row) => (
          <RelatedMessageRow
            key={`${row.messageId}:${row.purpose}`}
            row={row}
            detail={formatDateTime(row.createdAt)}
            leading={<Icon as={MessageSquare} className="size-4 text-muted-foreground" />}
            onOpenConversation={onOpenConversation}
          />
        ))}
      </SectionQuery>
    </DetailSection>
  );
}

export function RelatedMessageRow({
  row,
  detail,
  leading,
  onOpenConversation,
}: {
  row: RelatedMessage;
  detail?: string;
  leading?: ReactNode;
  onOpenConversation?: OnOpenConversation;
}) {
  return (
    <Row
      title={row.deletedAt ? "Deleted message" : row.body.split("\n")[0] || "Message"}
      subtitle={[purposeLabels[row.purpose], row.authorName, row.conversationName, detail]
        .filter(Boolean)
        .join(" · ")}
      leading={leading}
      chevron={!!onOpenConversation}
      onPress={
        onOpenConversation ? () => onOpenConversation(row.conversationId, row.messageId) : undefined
      }
    />
  );
}
