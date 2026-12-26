import type { SharedConversationStatus } from "@substrate/contracts/messaging/sharing";

import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import { AppTable, createAppColumnHelper, dateTimeColumn } from "@/components/data-table";
import { Tag } from "@/components/feedback/badges/tag";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Button } from "@/components/ui/button";
import {
  sharedConversationName,
  type CollaborationInvitation,
} from "@/lib/messaging/collaboration";
import type { SharedConversation } from "@/queries/messaging/sharing/options";
import { Globe, Inbox, Settings } from "lucide-react";

const hiddenName = "A channel you can’t open";
const statusLabels: Record<SharedConversationStatus, string> = { connected: "Shared" };

function partnerLabel({ partnerOrganizationName, partnerOrganizationCount }: SharedConversation) {
  if (!partnerOrganizationName) return null;
  return partnerOrganizationCount > 1
    ? `${partnerOrganizationName} and ${partnerOrganizationCount - 1} more`
    : partnerOrganizationName;
}

const conversationColumn = createAppColumnHelper<SharedConversation>();
const conversationColumns = conversationColumn.columns([
  conversationColumn.accessor((row) => sharedConversationName(row) ?? hiddenName, {
    id: "conversation",
    header: "Channel",
    cell: ({ row }) => <ConversationName conversation={row.original} />,
  }),
  conversationColumn.accessor((row) => partnerLabel(row) ?? "", {
    id: "partner",
    header: "Partner",
    cell: ({ getValue }) => (
      <span className="block truncate text-muted-foreground" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  conversationColumn.accessor("participantCount", {
    header: "Members",
    meta: { width: "w-28", align: "end" },
    cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
  }),
  conversationColumn.accessor((row) => (row.status ? statusLabels[row.status] : ""), {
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
      label={`Manage sharing for ${sharedConversationName(row) ?? "a channel you can’t open"}`}
      onClick={() => onManage(row)}
    >
      <Settings aria-hidden="true" />
    </RowAction>
  );
  return (
    <AppTable
      name="Shared channels"
      columns={conversationColumns}
      data={conversations}
      getRowId={(row) => row.id}
      loading={loading}
      loadingMessage="Loading shared channels"
      error={error}
      errorTitle="Couldn’t load shared channels"
      onRetry={onRetry}
      empty={{
        variant: "compact",
        icon: Globe,
        title: "No shared channels",
        description: "Share a channel from its menu.",
      }}
      onRowClick={onManage}
      rowActions={{
        label: (row) => `${sharedConversationName(row) ?? hiddenName} actions`,
        render: actions,
      }}
      renderMobileRow={(row) => {
        const count = row.participantCount;
        const members = count === null ? "" : `${count} ${count === 1 ? "member" : "members"}`;
        return (
          <>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <ConversationName conversation={row} wrap />
              <RowActions label={`${sharedConversationName(row) ?? hiddenName} actions`}>
                {actions(row)}
              </RowActions>
            </div>
            <p className="text-sm wrap-anywhere text-muted-foreground">
              {[partnerLabel(row), members].filter(Boolean).join(" · ")}
            </p>
            {row.status && <Tag>{statusLabels[row.status]}</Tag>}
          </>
        );
      }}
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
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Globe aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span
        className={wrap ? "min-w-0 font-medium wrap-anywhere" : "truncate font-medium"}
        title={wrap ? undefined : (name ?? hiddenName)}
      >
        {name ?? <span className="font-normal text-muted-foreground">{hiddenName}</span>}
      </span>
    </span>
  );
}

type InvitationActionProps = {
  pending: boolean;
  onRevoke: (invitation: CollaborationInvitation) => void;
};

function InvitationAction({
  row,
  pending,
  onRevoke,
}: InvitationActionProps & { row: CollaborationInvitation }) {
  return row.incoming ? (
    <Button asChild size="sm" variant="outline">
      <Link
        to="/accept-sharing/$invitationId"
        params={{ invitationId: row.id }}
        aria-label={`Review ${row.name}`}
      >
        Review
      </Link>
    </Button>
  ) : (
    <Button
      size="sm"
      variant="destructive-ghost"
      disabled={pending}
      aria-label={`Revoke the invitation to ${row.name}`}
      onClick={() => onRevoke(row)}
    >
      Revoke
    </Button>
  );
}

const invitationColumn = createAppColumnHelper<CollaborationInvitation>();

function invitationColumns(actions: InvitationActionProps) {
  return invitationColumn.columns([
    invitationColumn.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium" title={row.original.name}>
            {row.original.name}
          </span>
          {row.original.detail && (
            <span
              className="block truncate text-xs text-muted-foreground"
              title={row.original.detail}
            >
              {row.original.detail}
            </span>
          )}
        </span>
      ),
    }),
    invitationColumn.accessor("type", { header: "Type", meta: { width: "w-44" } }),
    invitationColumn.accessor("status", {
      header: "Status",
      meta: { width: "w-44" },
      cell: ({ getValue }) => <Tag>{getValue()}</Tag>,
    }),
    dateTimeColumn<CollaborationInvitation>((row) => row.expiresAt, {
      id: "expiresAt",
      header: "Expires",
    }),
    invitationColumn.display({
      id: "action",
      header: () => <span className="sr-only">Actions</span>,
      meta: { width: "w-28", align: "end", controls: true },
      cell: ({ row }) => <InvitationAction row={row.original} {...actions} />,
    }),
  ]);
}

export function CollaborationInvitationTable({
  invitations,
  loading,
  error,
  onRetry,
  pending,
  onRevoke,
}: {
  invitations: CollaborationInvitation[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  pending: boolean;
  onRevoke: (invitation: CollaborationInvitation) => void;
}) {
  const columns = useMemo(() => invitationColumns({ pending, onRevoke }), [pending, onRevoke]);
  return (
    <AppTable
      name="Collaboration invitations"
      columns={columns}
      data={invitations}
      getRowId={(row) => row.id}
      loading={loading}
      loadingMessage="Loading invitations"
      error={error}
      errorTitle="Couldn’t load invitations"
      onRetry={onRetry}
      empty={{ variant: "compact", icon: Inbox, title: "No pending invitations" }}
      renderMobileRow={(row) => (
        <>
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium wrap-anywhere">{row.name}</p>
            {row.detail && (
              <p className="text-sm wrap-anywhere text-muted-foreground">{row.detail}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {row.type}
            <Tag>{row.status}</Tag>
          </div>
          <InvitationAction row={row} pending={pending} onRevoke={onRevoke} />
        </>
      )}
    />
  );
}
