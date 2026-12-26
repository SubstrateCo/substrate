import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { useMemo } from "react";

import { InterfaceIcon } from "./interface-icon";
import { LocalFilterInput } from "./local-filter-input";
import { useInterfaceRendererContext } from "./renderer-context";
import {
  badgeTone,
  booleanProp,
  childKey,
  displayValue,
  extractSearchText,
  nodeSelectionId,
  scalarStringProp,
  stringProp,
} from "./renderer-props";
import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { Tag } from "@/components/feedback/badges/tag";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { Table2 } from "lucide-react";

type TableRowDatum = {
  rowId: string;
  selectionId: string;
  selectionLabel: string;
  selectionDetail?: string;
  cells: InterfaceNode[];
  cellTexts: string[];
  searchText: string;
};

const columnHelper = createAppColumnHelper<TableRowDatum>();

function DataTableCell({ datum, columnIndex }: { datum: TableRowDatum; columnIndex: number }) {
  const { selected } = useInterfaceRendererContext();
  const isSelectedFirstCell = columnIndex === 0 && datum.selectionId === selected?.id;
  const cell = datum.cells[columnIndex];
  const fallbackText = datum.cellTexts[columnIndex] ?? "";

  let content: React.ReactNode = fallbackText;
  if (cell?.type === "Badge") {
    content = (
      <Tag tone={badgeTone(cell)} size="sm">
        {displayValue(cell)}
      </Tag>
    );
  } else if (cell?.type === "Icon") {
    content = <InterfaceIcon node={cell} />;
  } else if (cell?.type === "Metric") {
    const label = stringProp(cell, "label");
    const text = scalarStringProp(cell, "value") ?? "";
    content = label ? `${label}: ${text}` : text;
  } else if (cell) {
    content = displayValue(cell);
  }

  return (
    <span
      className={cn(
        "block wrap-anywhere whitespace-normal",
        isSelectedFirstCell && "font-medium text-primary",
      )}
    >
      {content}
    </span>
  );
}

function buildTableColumns(headers: string[]) {
  return columnHelper.columns(
    headers.map((headerText, columnIndex) =>
      columnHelper.accessor((row) => row.cellTexts[columnIndex] ?? "", {
        id: `col-${columnIndex}`,
        header: headerText,
        cell: ({ row }) => <DataTableCell datum={row.original} columnIndex={columnIndex} />,
      }),
    ),
  );
}

export function InterfaceDataTable({ node, path }: { node: InterfaceNode; path: string }) {
  const { select, filters } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const tableName = title ?? "Table";
  const searchable = booleanProp(node, "searchable");
  const filterKey = node.id ? `table:${node.id}` : `table:${path}`;
  const query = searchable ? (filters[filterKey] ?? "").trim().toLowerCase() : "";

  const rowNodes = node.children.filter((child) => child.type === "Row");
  const headerRow = rowNodes[0];
  const bodyRowNodes = rowNodes.slice(1);

  const columnCount = Math.max(
    headerRow?.children.length ?? 0,
    ...bodyRowNodes.map((row) => row.children.length),
  );

  const headers = Array.from({ length: columnCount }, (_, index) => {
    const cell = headerRow?.children[index];
    const text = cell ? displayValue(cell).trim() : "";
    return text || `Column ${index + 1}`;
  });
  const headerSignature = headers.join("\u001f");

  const rows: TableRowDatum[] = bodyRowNodes.map((row, rowIndex) => {
    const key = childKey(row, path, rowIndex + 1);
    const cellTexts = Array.from({ length: columnCount }, (_, colIndex) => {
      const cell = row.children[colIndex];
      return cell ? displayValue(cell) : "";
    });
    const label = stringProp(row, "label") ?? cellTexts[0] ?? `Row ${rowIndex + 1}`;
    const remaining = cellTexts.slice(1).filter(Boolean).join(" · ");
    const detail = stringProp(row, "detail") ?? (remaining || undefined);
    return {
      rowId: key,
      selectionId: nodeSelectionId(row, key),
      selectionLabel: label,
      selectionDetail: detail,
      cells: row.children,
      cellTexts,
      searchText: `${extractSearchText(row)} ${cellTexts.join(" ")}`.toLowerCase(),
    };
  });

  const filteredRows = query ? rows.filter((row) => row.searchText.includes(query)) : rows;

  const columns = useMemo(() => {
    const headerList = headerSignature ? headerSignature.split("\u001f") : [];
    return buildTableColumns(headerList);
  }, [headerSignature]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(title || searchable) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && (
            <Heading level={3} variant="title">
              {title}
            </Heading>
          )}
          {searchable && <LocalFilterInput filterKey={filterKey} label={`Filter ${tableName}`} />}
        </div>
      )}
      <AppTable
        name={tableName}
        columns={columns}
        data={filteredRows}
        getRowId={(row) => row.rowId}
        onRowClick={(row) =>
          select({
            id: row.selectionId,
            label: row.selectionLabel,
            detail: row.selectionDetail,
          })
        }
        empty={{
          title: query ? "No matching rows" : "No rows",
          icon: Table2,
          variant: "compact",
        }}
      />
    </div>
  );
}
