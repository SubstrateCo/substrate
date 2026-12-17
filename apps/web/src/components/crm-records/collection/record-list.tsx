import { useMemo } from "react";

import { singularLabels, type CrmKind } from "../record-kinds";
import {
  AppTable,
  createAppColumnHelper,
  tableLink,
  type AppTablePagination,
} from "@/components/data-table";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { directoryLink } from "@/lib/navigation/record-links";
import { Building2, Handshake, Plus, Users } from "lucide-react";

export type CrmListRow = {
  entityId: string;
  name: string;
  description?: string | null;
  amount?: string;
};

const column = createAppColumnHelper<CrmListRow>();

function recordColumns(kind: CrmKind, organizationId: string) {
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
    column.accessor((row) => row.description ?? "", {
      id: "detail",
      header: { deals: "Stage / outcome", companies: "Domain", contacts: "Notes" }[kind],
      cell: ({ getValue }) => (
        <span className="block max-w-80 truncate text-muted-foreground">{getValue()}</span>
      ),
    }),
    ...(kind === "deals"
      ? [
          column.accessor("amount", {
            header: "Amount",
            meta: { align: "end", width: "w-36" },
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
  kind: CrmKind;
  rows: CrmListRow[];
  loading?: boolean;
  fetching?: boolean;
  pagination?: AppTablePagination;
  filtered?: boolean;
  onCreate?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const columns = useMemo(() => recordColumns(kind, organizationId), [kind, organizationId]);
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
        icon: { companies: Building2, contacts: Users, deals: Handshake }[kind],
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
        const { description: detail, amount } = row;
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
            {(detail || amount) && (
              <p className="flex justify-between gap-3 text-sm text-muted-foreground">
                <span className="min-w-0 wrap-anywhere">{detail}</span>
                {amount && <span className="shrink-0 tabular-nums">{amount}</span>}
              </p>
            )}
          </div>
        );
      }}
    />
  );
}
