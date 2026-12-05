import type { SharedConversationStatus } from "@substrate/contracts/messaging/sharing";

import type { SharedConversation } from "@/api/messaging/sharing";
import { Tag } from "@/components/feedback/badges/tag";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { sharedConversationName } from "@/lib/messaging/collaboration";
import { Globe, Settings } from "lucide-react";

const hiddenName = "A conversation you can’t open";

const statusLabels: Record<SharedConversationStatus, string> = {
  connected: "Connected",
  "needs-approval": "Needs approval",
  invited: "Invited",
};

const column = createAppColumnHelper<SharedConversation>();
const columns = column.columns([
  column.accessor((row) => sharedConversationName(row) ?? hiddenName, {
    id: "conversation",
    header: "Conversation",
    cell: ({ row }) => <ConversationName conversation={row.original} />,
  }),
  column.accessor((row) => partnerLabel(row) ?? "", {
    id: "partner",
    header: "Partner",
    cell: ({ getValue }) => (
      <span className="block truncate text-muted-foreground" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor("participantCount", {
    header: "Members",
    meta: { width: "w-28", align: "end" },
    cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
  }),
  column.accessor((row) => (row.status ? statusLabels[row.status] : ""), {
    id: "status",
    header: "Status",
    meta: { width: "w-36" },
    cell: ({ getValue }) => getValue() && <Tag>{getValue()}</Tag>,
  }),
]);

export function SharedConversationTable({
  conversations,
  loading,
  error,
  onRetry,
  onManage,
}: {
  conversations: SharedConversation[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onManage: (conversation: SharedConversation) => void;
}) {
  const actions = (row: SharedConversation) => (
    <RowAction
      label={`Manage sharing for ${sharedConversationName(row) ?? "a conversation you can’t open"}`}
      onClick={() => onManage(row)}
    >
      <Settings aria-hidden="true" />
    </RowAction>
  );
  return (
    <AppTable
      name="Shared conversations"
      columns={columns}
      data={conversations}
      getRowId={(row) => row.id}
      loading={loading}
      loadingMessage="Loading shared conversations"
      error={error}
      errorTitle="Couldn’t load shared conversations"
      onRetry={onRetry}
      empty={{
        variant: "compact",
        icon: Globe,
        title: "No shared conversations",
        description:
          "Share a channel from its conversation menu. Conversations shared with partner organizations appear here.",
      }}
      onRowClick={onManage}
      rowActions={{
        label: (row) => `${sharedConversationName(row) ?? hiddenName} actions`,
        render: actions,
      }}
      renderMobileRow={(row) => (
        <>
          <div className="flex min-w-0 items-start justify-between gap-3">
            <ConversationName conversation={row} wrap />
            <RowActions label={`${sharedConversationName(row) ?? hiddenName} actions`}>
              {actions(row)}
            </RowActions>
          </div>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {[partnerLabel(row), memberLabel(row.participantCount)].filter(Boolean).join(" · ")}
          </p>
          {row.status && <Tag>{statusLabels[row.status]}</Tag>}
        </>
      )}
    />
  );
}

function ConversationName({
  conversation,
  wrap = false,
}: {
  conversation: SharedConversation;
  wrap?: boolean;
}) {
  const name = sharedConversationName(conversation);
  const iconClass = "size-4 shrink-0 text-muted-foreground";
  return (
    <span className="flex min-w-0 items-center gap-2">
      {conversation.kind === "channel" ? (
        <Globe aria-hidden="true" className={iconClass} />
      ) : (
        <ConversationKindIcon kind={conversation.kind} className={iconClass} />
      )}
      <span
        className={wrap ? "min-w-0 font-medium wrap-anywhere" : "truncate font-medium"}
        title={wrap ? undefined : (name ?? hiddenName)}
      >
        {name ?? <span className="font-normal text-muted-foreground">{hiddenName}</span>}
      </span>
    </span>
  );
}

function partnerLabel({ partnerOrganizationName, partnerOrganizationCount }: SharedConversation) {
  if (!partnerOrganizationName) return null;
  return partnerOrganizationCount > 1
    ? `${partnerOrganizationName} and ${partnerOrganizationCount - 1} more`
    : partnerOrganizationName;
}

function memberLabel(count: number | null) {
  if (count === null) return "";
  return `${count} ${count === 1 ? "member" : "members"}`;
}
