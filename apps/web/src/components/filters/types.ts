import type { NumberFilterOperator } from "@substrate/contracts/filters";

import type { ReactNode } from "react";

import type { LucideIcon } from "lucide-react";

type OptionFilterOperator = "is" | "is not";
type DateFilterOperator = "is" | "is before" | "is after";
type TextFilterOperator = "contains" | "is" | "is not";
export type FilterOperators<T extends FilterOperator = FilterOperator> = readonly [T, ...T[]];
export type FilterOperator =
  | OptionFilterOperator
  | DateFilterOperator
  | NumberFilterOperator
  | TextFilterOperator;

export type FilterOption = {
  value: string;
  label: string;
  /** A second line that search also matches, such as a person's email. */
  detail?: string | null;
  icon?: ReactNode;
  group?: string;
};

type FilterFieldBase<Id extends string> = {
  id: Id;
  label: string;
  icon: LucideIcon;
  required?: boolean;
};

export type OptionFilterField<Id extends string = string> = FilterFieldBase<Id> & {
  kind: "option";
  multiple?: boolean;
  checks?: "chosen" | "unchosen";
  emptyClause?: FilterClause;
  options: readonly FilterOption[];
  operators?: FilterOperators<OptionFilterOperator>;
  pluralLabel?: string;
  loading?: boolean;
  error?: string;
  emptyLabel?: string;
};

export type DateFilterField<Id extends string = string> = FilterFieldBase<Id> & {
  kind: "date";
  operators?: FilterOperators<DateFilterOperator>;
};

export type NumberFilterField<Id extends string = string> = FilterFieldBase<Id> & {
  kind: "number";
  operators?: FilterOperators<NumberFilterOperator>;
  numeric?: "decimal";
};

export type TextFilterField<Id extends string = string> = FilterFieldBase<Id> & {
  kind: "text";
  operators?: FilterOperators<TextFilterOperator>;
};

export type FilterField<Id extends string = string> =
  | OptionFilterField<Id>
  | DateFilterField<Id>
  | NumberFilterField<Id>
  | TextFilterField<Id>;

export type FilterClause = { operator: FilterOperator; values: readonly string[] };

export type FilterEditorProps<Field extends FilterField = FilterField> = {
  field: Field;
  clause?: FilterClause;
  onChange: (clause: FilterClause | undefined) => void;
  onDone: () => void;
};

export type FilterValue<Id extends string = string> = Partial<Record<Id, FilterClause>>;
