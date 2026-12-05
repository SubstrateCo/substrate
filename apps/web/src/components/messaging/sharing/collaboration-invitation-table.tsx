import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { AppTable, createAppColumnHelper, dateTimeColumn } from "@/components/table";
import { Button } from "@/components/ui/button";
import type { CollaborationInvitation } from "@/lib/messaging/collaboration";
import { Inbox } from "lucide-react";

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
      empty={{
        variant: "compact",
        icon: Inbox,
        title: "No pending invitations",
        description:
          "Connection requests and invitations to share a conversation appear here until someone accepts them.",
      }}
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

type ActionProps = {
  pending: boolean;
  onRevoke: (invitation: CollaborationInvitation) => void;
};

function InvitationAction({
  row,
  pending,
  onRevoke,
}: ActionProps & { row: CollaborationInvitation }) {
  if (row.incoming)
    return (
      <Button asChild size="sm" variant="outline">
        <Link
          to="/accept-sharing/$invitationId"
          params={{ invitationId: row.id }}
          aria-label={`Review ${row.name}`}
        >
          Review
        </Link>
      </Button>
    );
  return (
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

function invitationColumns(actions: ActionProps) {
  const column = createAppColumnHelper<CollaborationInvitation>();
  return column.columns([
    column.accessor("name", {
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
    column.accessor("type", { header: "Type", meta: { width: "w-44" } }),
    column.accessor("status", {
      header: "Status",
      meta: { width: "w-44" },
      cell: ({ getValue }) => <Tag>{getValue()}</Tag>,
    }),
    dateTimeColumn<CollaborationInvitation>((row) => row.expiresAt, {
      id: "expiresAt",
      header: "Expires",
    }),
    column.display({
      id: "action",
      header: () => <span className="sr-only">Actions</span>,
      meta: { width: "w-28", align: "end", controls: true },
      cell: ({ row }) => <InvitationAction row={row.original} {...actions} />,
    }),
  ]);
}
