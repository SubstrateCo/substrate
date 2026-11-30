import type { DealOutcome } from "@substrate/contracts/crm/input";

import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import { dealAmount, outcomeLabel, sectionLabels, singularLabels, type CrmKind } from "./crm-types";
import {
  AppTable,
  createAppColumnHelper,
  tableLink,
  type AppTablePagination,
} from "@/components/table";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";
import { Building2, Handshake, Plus, Users } from "lucide-react";

export type CrmListRow = {
  entityId: string;
  name: string;
  description?: string | null;
  amount?: string | null;
  currency?: string | null;
  outcome?: DealOutcome;
  stageName?: string;
};

const column = createAppColumnHelper<CrmListRow>();

function recordColumns(kind: CrmKind, organizationId: string) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <Link
          {...recordLink(organizationId, kind, row.original.entityId)}
          resetScroll={kind === "accounts"}
          className={tableLink}
          title={row.original.name}
        >
          {row.original.name}
        </Link>
      ),
    }),
    column.accessor((row) => (kind === "deals" ? dealStatus(row) : (row.description ?? "")), {
      id: "detail",
      header: { deals: "Stage / outcome", accounts: "Domain", contacts: "Notes" }[kind],
      cell: ({ getValue }) => (
        <span className="block max-w-80 truncate text-muted-foreground">{getValue()}</span>
      ),
    }),
    ...(kind === "deals"
      ? [
          column.accessor(
            (row) => (row.amount == null ? "" : dealAmount(row.amount, row.currency ?? null)),
            {
              id: "amount",
              header: "Amount",
              meta: { align: "end", width: "w-36" },
            },
          ),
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
        icon: { accounts: Building2, contacts: Users, deals: Handshake }[kind],
        title: filtered ? `No ${kind} found` : `No ${kind} yet`,
        description: filtered
          ? "Try a different search or filter."
          : `${sectionLabels[kind]} you create appear here.`,
        action: !filtered && onCreate && (
          <Button onClick={onCreate}>
            <Plus aria-hidden />
            New {singularLabels[kind]}
          </Button>
        ),
      }}
      renderMobileRow={(row) => {
        const detail = kind === "deals" ? dealStatus(row) : row.description;
        const amount =
          kind === "deals" && row.amount != null
            ? dealAmount(row.amount, row.currency ?? null)
            : "";
        return (
          <div className="min-w-0 space-y-1">
            <Link
              {...recordLink(organizationId, kind, row.entityId)}
              resetScroll={kind === "accounts"}
              className="block font-medium wrap-anywhere underline-offset-4 hover:underline"
            >
              {row.name}
            </Link>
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

function dealStatus(row: CrmListRow) {
  if (row.outcome === "open") return row.stageName ?? "Open";
  return outcomeLabel(row.outcome ?? "open");
}
