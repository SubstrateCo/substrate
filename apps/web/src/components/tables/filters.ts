import { tableFilterSpec } from "@substrate/contracts/tables/filters";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { TableActor } from "./types";
import type { FilterField } from "@/components/filters/types";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { CalendarDays, Check, Hash, ListFilter, Type, Users, type LucideIcon } from "lucide-react";

const icons: Record<Exclude<TableColumn["type"], "record">, LucideIcon> = {
  number: Hash,
  date: CalendarDays,
  datetime: CalendarDays,
  checkbox: Check,
  actor: Users,
  select: ListFilter,
  multi_select: ListFilter,
  text: Type,
  url: Type,
};

/** The filter bar's fields: each column's shared filter, with its icon and the table's people. */
export function tableFilterFields(columns: TableColumn[], actors: TableActor[]): FilterField[] {
  return columns.flatMap((column): FilterField[] => {
    const spec = tableFilterSpec(column);
    if (!spec || column.type === "record") return [];
    const base = { id: column.id, label: column.name, icon: icons[column.type] };
    if (spec.kind === "option")
      return [
        {
          ...base,
          ...spec,
          options: column.type === "actor" ? actorFilterOptions(actors) : spec.options,
        },
      ];
    return [{ ...base, ...spec }];
  });
}
