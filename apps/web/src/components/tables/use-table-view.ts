import type { TableColumn, TableView } from "@substrate/contracts/tables/input";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { fromTableFilters, toTableFilters } from "./filters";
import type { TableDetail } from "./types";
import { viewChanged, viewQuery, type ViewQuery } from "./view-query";
import { useCursorPages } from "@/components/data-table";
import { useTableWrites } from "@/queries/tables/mutations";
import { tableRowsQueryOptions } from "@/queries/tables/options";

const maxPageSize = 100;

export function useTableView({
  organizationId,
  table,
  viewId,
  onViewChange,
  pageSize: fixedPageSize,
}: {
  organizationId: string;
  table: TableDetail["table"];
  viewId?: string;
  onViewChange?: (viewId: string | undefined) => void;
  pageSize?: number;
}) {
  const [ownViewId, setOwnViewId] = useState(viewId);
  const selectedViewId = onViewChange ? viewId : ownViewId;
  const selectView = onViewChange ?? setOwnViewId;
  const view = table.views.find((item) => item.id === selectedViewId);
  const [query, setQuery] = useState(() => viewQuery(table.columns, view));
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const viewBaseVersion = useRef(table.schemaVersion);
  const pages = useCursorPages<string>();
  const [pageSize, setPageSize] = useState(fixedPageSize);
  const { sort, visible } = query;
  const filters = [...toTableFilters(table.columns, query.filters), ...query.additional];
  const rows = useQuery({
    ...tableRowsQueryOptions(organizationId, {
      tableId: table.entityId,
      filters,
      sort,
      columnIds: visible,
      cursor: pages.cursor,
      limit: pageSize ?? 1,
    }),
    enabled: pageSize !== undefined,
    placeholderData: keepPreviousData,
  });
  const writes = useTableWrites(organizationId, table.entityId, pages.reset);

  const changeQuery = (change: Partial<ViewQuery>, ruleId = "") => {
    if ("filters" in change || "additional" in change) setSelectedRuleId(ruleId);
    setQuery((current) => ({ ...current, ...change }));
    pages.reset();
  };
  const chooseRule = (id: string) => {
    const rule = table.rules.find((item) => item.id === id);
    const next = fromTableFilters(table.columns, rule?.filters ?? []);
    changeQuery({ filters: next.value, additional: next.additional }, id);
  };
  const chooseView = (id: string) => {
    const next = table.views.find((item) => item.id === id);
    changeQuery(viewQuery(table.columns, next));
    selectView(id || undefined);
    viewBaseVersion.current = table.schemaVersion;
  };

  const updateSchema = async (
    expectedSchemaVersion: number,
    change: Parameters<typeof writes.updateSchema>[1],
  ) => {
    const result = await writes.updateSchema(expectedSchemaVersion, change);
    // Only our own writes against this draft's base can advance it.
    if (viewBaseVersion.current === expectedSchemaVersion && "schemaVersion" in result)
      viewBaseVersion.current = result.schemaVersion;
  };
  const saveView = async (name: string, renaming?: TableView) => {
    if (renaming) {
      return updateSchema(table.schemaVersion, {
        views: table.views.map((item) => (item.id === renaming.id ? { ...item, name } : item)),
      });
    }
    const saved: TableView = {
      id: view?.id ?? crypto.randomUUID(),
      name,
      filters,
      sort,
      visibleColumnIds: visible,
    };
    await updateSchema(viewBaseVersion.current, {
      views: [...table.views.filter((item) => item.id !== saved.id), saved],
    });
    selectView(saved.id);
  };
  const saveColumn = async (baseVersion: number, column: TableColumn) => {
    const exists = table.columns.some((item) => item.id === column.id);
    await updateSchema(baseVersion, {
      columns: exists
        ? table.columns.map((item) => (item.id === column.id ? column : item))
        : [...table.columns, column],
    });
    if (!exists) setQuery((cur) => ({ ...cur, visible: [...cur.visible, column.id] }));
  };

  const pagination = pages.tablePagination(rows.data?.nextCursor, {
    pageSize: pageSize ?? 1,
    onFitPageSize:
      fixedPageSize === undefined
        ? (fit) => {
            const next = Math.min(fit, maxPageSize);
            if (next === pageSize) return;
            setPageSize(next);
            pages.reset();
          }
        : undefined,
    sorting: {
      value: sort ? [{ id: sort.fieldId, desc: sort.direction === "desc" }] : [],
      onChange: (value) => {
        const first = value.at(0);
        changeQuery({
          sort: first ? { fieldId: first.id, direction: first.desc ? "desc" : "asc" } : null,
        });
      },
    },
  });
  const retry = () => {
    pages.reset();
    void rows.refetch();
  };

  return {
    view,
    dirty: viewChanged(table.columns, query, view),
    chooseView,
    selectedRuleId,
    chooseRule,
    query,
    changeQuery,
    rows,
    pagination,
    retry,
    writes: { ...writes, updateSchema, saveView, saveColumn },
  };
}
