import type { Connections } from "@/api/connections";
import { Tag } from "@/components/feedback/badges/tag";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { Globe, Unplug } from "lucide-react";

type Connection = Connections["connections"][number];

const column = createAppColumnHelper<Connection>();
const columns = column.columns([
  column.accessor("name", {
    header: "Organization",
    cell: ({ getValue }) => (
      <span className="block truncate font-medium" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor((row) => connectionStatus(row), {
    id: "status",
    header: "Status",
    meta: { width: "w-36" },
    cell: ({ row }) => <Tag>{connectionStatus(row.original)}</Tag>,
  }),
]);

export function ConnectionTable({
  connections,
  loading,
  error,
  onRetry,
  canDisconnect,
  pending,
  onDisconnect,
}: {
  connections: Connection[];
  loading: boolean;
  error: Error | null;
  onRetry?: () => void;
  canDisconnect: boolean;
  pending: boolean;
  onDisconnect: (connection: Connection) => void;
}) {
  const actions = (row: Connection) =>
    canDisconnect &&
    !row.disconnectedAt && (
      <RowAction
        label={`Disconnect ${row.name}`}
        destructive
        disabled={pending}
        onClick={() => onDisconnect(row)}
      >
        <Unplug aria-hidden="true" />
      </RowAction>
    );
  return (
    <AppTable
      name="Connected organizations"
      columns={columns}
      data={connections}
      getRowId={(row) => row.id}
      loading={loading}
      loadingMessage="Loading connections"
      error={error}
      errorTitle="Couldn’t load connections"
      onRetry={onRetry}
      empty={{
        variant: "compact",
        icon: Globe,
        title: "No connections yet",
        description: "Connect a partner organization to start sharing channels.",
      }}
      rowActions={{ label: (row) => `${row.name} actions`, render: actions }}
      renderMobileRow={(row) => (
        <>
          <div className="flex min-w-0 items-start justify-between gap-3">
            <span className="min-w-0 font-medium wrap-anywhere">{row.name}</span>
            <RowActions label={`${row.name} actions`}>{actions(row)}</RowActions>
          </div>
          <Tag>{connectionStatus(row)}</Tag>
        </>
      )}
    />
  );
}

function connectionStatus(connection: Connection) {
  return connection.disconnectedAt ? "Disconnected" : "Connected";
}
