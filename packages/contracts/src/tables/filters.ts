import type { TableColumn, TableFilter, TableView } from "./input.ts";

type OptionOperator = "is" | "is not";
type DateOperator = "is" | "is before" | "is after";
type NumberOperator = "less than" | "equal to" | "greater than" | "between";
type TextOperator = "contains" | "is" | "is not";
export type TableFilterOperator = OptionOperator | DateOperator | NumberOperator | TextOperator;
/** One column's filter as a filter bar edits it: an operator and its values as text. */
export type TableFilterClause = { operator: TableFilterOperator; values: readonly string[] };
export type TableFilterValue = Partial<Record<string, TableFilterClause>>;

/**
 * How a filter bar edits one column. Actor fields carry no options here: each app lists its people
 * with their pictures.
 */
export type TableFilterSpec =
  | {
      kind: "option";
      multiple?: boolean;
      operators: readonly OptionOperator[];
      options: readonly { value: string; label: string }[];
    }
  | { kind: "date"; operators: readonly DateOperator[] }
  | { kind: "number"; numeric: "decimal"; operators: readonly NumberOperator[] }
  | { kind: "text"; operators?: readonly TextOperator[] };

/**
 * A column's filter. Record columns have none: their filters need record IDs, so a saved view's
 * record filter stays an advanced filter.
 */
export function tableFilterSpec(column: TableColumn): TableFilterSpec | undefined {
  switch (column.type) {
    case "record":
      return undefined;
    case "number":
      return {
        kind: "number",
        numeric: "decimal",
        operators: ["equal to", "less than", "greater than"],
      };
    case "date":
      return { kind: "date", operators: ["is", "is before", "is after"] };
    case "checkbox":
      return {
        kind: "option",
        operators: ["is", "is not"],
        options: [
          { value: "true", label: "Checked" },
          { value: "false", label: "Unchecked" },
        ],
      };
    case "actor":
      return { kind: "option", multiple: true, operators: ["is", "is not"], options: [] };
    case "select":
    case "multi_select":
      return {
        kind: "option",
        multiple: true,
        operators: ["is", "is not"],
        options: column.options.map((option) => ({ value: option.id, label: option.name })),
      };
    case "datetime":
      return { kind: "text", operators: ["is", "is not"] };
    case "text":
    case "url":
      return { kind: "text" };
  }
}

export function toTableFilters(columns: TableColumn[], value: TableFilterValue): TableFilter[] {
  return columns.flatMap((column): TableFilter[] => {
    const clause = value[column.id];
    if (!clause?.values.length) return [];
    if (column.type === "actor" || column.type === "select" || column.type === "multi_select")
      return [
        {
          fieldId: column.id,
          operator: clause.operator === "is not" ? "none_of" : "any_of",
          value: [...clause.values],
        },
      ];
    const operators: Partial<Record<TableFilterOperator, TableFilter["operator"]>> = {
      contains: "contains",
      "is not": "neq",
      "less than": "lt",
      "is before": "lt",
      "greater than": "gt",
      "is after": "gt",
    };
    const operator = operators[clause.operator] ?? "eq";
    let compared: TableFilter["value"] = clause.values[0]!;
    if (column.type === "number") compared = Number(compared);
    if (column.type === "checkbox") compared = compared === "true";
    return [{ fieldId: column.id, operator, value: compared }];
  });
}

/** A saved view's filters as filter bar clauses, and the filters the bar cannot show. */
export function fromTableFilters(columns: TableColumn[], filters: TableFilter[]) {
  const value: TableFilterValue = {};
  const additional: TableFilter[] = [];
  for (const filter of filters) {
    const column = columns.find((column) => column.id === filter.fieldId);
    let operator: TableFilterOperator | undefined;
    if (filter.operator === "contains") operator = "contains";
    if (filter.operator === "eq") operator = column?.type === "number" ? "equal to" : "is";
    if (filter.operator === "neq") operator = "is not";
    if (filter.operator === "lt") operator = column?.type === "number" ? "less than" : "is before";
    if (filter.operator === "gt")
      operator = column?.type === "number" ? "greater than" : "is after";
    if (filter.operator === "any_of") operator = "is";
    if (filter.operator === "none_of") operator = "is not";
    if (!column || !operator || filter.value === undefined) {
      additional.push(filter);
      continue;
    }
    const spec = tableFilterSpec(column);
    const operators: readonly TableFilterOperator[] | undefined = spec?.operators;
    const supported = !!spec && (!operators || operators.includes(operator));
    if (!supported || (column.type === "number" && filter.operator === "neq")) {
      additional.push(filter);
      continue;
    }
    value[filter.fieldId] = {
      operator,
      values: Array.isArray(filter.value) ? filter.value : [String(filter.value)],
    };
  }
  return { value, additional };
}

/** What a table shows: the filter bar's clauses, saved filters it cannot show, sort and columns. */
export type ViewQuery = {
  filters: TableFilterValue;
  /** Saved filters the filter bar cannot show. */
  additional: TableFilter[];
  sort: TableView["sort"];
  visible: string[];
};

/** The rows a saved view shows, or every row and column without one. */
export function viewQuery(columns: TableColumn[], view: TableView | undefined): ViewQuery {
  const parsed = fromTableFilters(columns, view?.filters ?? []);
  return {
    filters: parsed.value,
    additional: parsed.additional,
    sort: view?.sort ?? null,
    visible: view?.visibleColumnIds ?? columns.map((column) => column.id),
  };
}

/** Whether two queries show the same rows and columns, as a saved view would store them. */
export function sameViewQuery(columns: TableColumn[], left: ViewQuery, right: ViewQuery) {
  const key = (query: ViewQuery) =>
    JSON.stringify([
      [...toTableFilters(columns, query.filters), ...query.additional],
      query.sort,
      query.visible,
    ]);
  return key(left) === key(right);
}
