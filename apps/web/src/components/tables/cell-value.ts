import type { CellValue, TableColumn } from "@substrate/contracts/tables/input";

import type { TableActor } from "./types";
import { formatDateTime, formatDueDate } from "@/lib/format/date";
import { z } from "zod";

export function cellText(
  column: TableColumn,
  value: CellValue | undefined,
  actors: TableActor[],
): string {
  if (value === undefined) return "Not set";
  switch (column.type) {
    case "number": {
      const parsed = z.number().safeParse(value);
      if (!parsed.success) return "Invalid number";
      return new Intl.NumberFormat(undefined, {
        style: column.format === "number" ? "decimal" : column.format,
        currency: column.format === "currency" ? column.currency : undefined,
        minimumFractionDigits: column.decimals,
        maximumFractionDigits: column.decimals,
      }).format(parsed.data);
    }
    case "actor":
      return Array.isArray(value)
        ? value
            .map((id) => {
              const actor = actors.find((actor) => actor.entityId === id);
              return actor
                ? `${actor.name}${actor.type === "agent" ? " (Agent)" : ""}`
                : "Unavailable assignee";
            })
            .join(", ") || "Not set"
        : "Not set";
    case "select":
      return column.options.find((option) => option.id === value)?.name ?? "Not set";
    case "multi_select":
      return Array.isArray(value)
        ? value
            .map(
              (id) =>
                column.options.find((option) => option.id === id)?.name ?? "Unavailable option",
            )
            .join(", ") || "Not set"
        : "Not set";
    case "checkbox":
      return value === true ? "Checked" : "Unchecked";
    case "date":
      return formatDueDate(String(value))?.label ?? String(value);
    case "datetime":
      return formatDateTime(String(value));
    case "text":
    case "url":
      return String(value);
  }
}
