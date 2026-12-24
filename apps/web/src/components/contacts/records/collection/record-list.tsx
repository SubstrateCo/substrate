import { useMemo } from "react";

import { singularLabels, type ContactKind } from "../record-kinds";
import { useRecordFields } from "../use-record-fields";
import {
  AppTable,
  createAppColumnHelper,
  tableLink,
  type AppTablePagination,
} from "@/components/data-table";
import { IntentLink } from "@/components/links/intent-link";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { directoryLink } from "@/lib/navigation/record-links";
import { Building2, Plus, Users } from "lucide-react";

export type ContactListRow = {
  entityId: string;
  name: string;
  description?: string | null;
};

const column = createAppColumnHelper<ContactListRow>();

function recordColumns(kind: ContactKind, organizationId: string, showDetail: boolean) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <IntentLink
          intent={{ organizationId, kind: singularLabels[kind], id: row.original.entityId }}
          {...directoryLink(organizationId, kind, row.original.entityId)}
          resetScroll={false}
          className={tableLink}
          title={row.original.name}
        >
          {row.original.name}
        </IntentLink>
      ),
    }),
    ...(showDetail
      ? [
          column.accessor((row) => row.description ?? "", {
            id: "detail",
            header: { companies: "Domain", contacts: "Notes" }[kind],
            cell: ({ getValue }) => (
              <span className="block max-w-80 truncate text-muted-foreground">{getValue()}</span>
            ),
          }),
        ]
      : []),
  ]);
}

export function RecordList({
  kind,
  rows,
  loading = false,
  fetching = false,
  pagination,
  filtered = false,
  onCreate,
}: {
  kind: ContactKind;
  rows: ContactListRow[];
  loading?: boolean;
  fetching?: boolean;
  pagination?: AppTablePagination;
  filtered?: boolean;
  onCreate?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const fields = useRecordFields(singularLabels[kind]);
  const showDetail = fields.read(kind === "contacts" ? "notes" : "domain");
  const columns = useMemo(
    () => recordColumns(kind, organizationId, showDetail),
    [kind, organizationId, showDetail],
  );
  return (
    <AppTable
      name={kind}
      columns={columns}
      data={rows}
      getRowId={(row) => row.entityId}
      loading={loading}
      loadingMessage={`Loading ${kind}`}
      fetching={fetching}
      pagination={pagination}
      empty={{
        icon: { companies: Building2, contacts: Users }[kind],
        title: filtered ? `No ${kind} found` : `No ${kind} yet`,
        description: filtered ? "Try a different search or filter." : undefined,
        action: !filtered && onCreate && (
          <Button onClick={onCreate}>
            <Plus aria-hidden />
            New {singularLabels[kind]}
          </Button>
        ),
      }}
      renderMobileRow={(row) => {
        const { description: detail } = row;
        return (
          <div className="min-w-0 space-y-1">
            <IntentLink
              intent={{ organizationId, kind: singularLabels[kind], id: row.entityId }}
              {...directoryLink(organizationId, kind, row.entityId)}
              resetScroll={false}
              className="block font-medium wrap-anywhere underline-offset-4 hover:underline"
            >
              {row.name}
            </IntentLink>
            {showDetail && detail && (
              <p className="text-sm wrap-anywhere text-muted-foreground">{detail}</p>
            )}
          </div>
        );
      }}
    />
  );
}
