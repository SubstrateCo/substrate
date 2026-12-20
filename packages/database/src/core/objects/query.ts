import { ValidationError } from "../../errors";
import type {
  FieldBinding,
  FieldCodec,
  FieldOperator,
  ObjectDefinition,
  ObjectFields,
  ObjectPredicate,
} from "./api";
import { objectField } from "./definition";
import { objectProjection } from "./projection";
import { and, sql, type AnyColumn, type SQL } from "drizzle-orm";

export type ScalarQueryType =
  | "text"
  | "url"
  | "number"
  | "checkbox"
  | "date"
  | "datetime"
  | "select";

/** The repository supplies an already typed column or expression, including sparse JSON casts. */
export function scalarFieldBinding<Value, Selection extends AnyColumn | SQL>(
  input: Omit<FieldBinding<Value, Selection>, "predicate"> & {
    readonly type: ScalarQueryType;
    readonly codec: FieldCodec<Value>;
    readonly empty?: SQL;
  },
): FieldBinding<Value, Selection> {
  const expression = input.select;
  return {
    key: input.key,
    partition: input.partition,
    select: input.select,
    read: input.read,
    sort: input.sort ?? sql`${expression}`,
    predicate(operator, value) {
      const empty = input.empty ?? sql`${expression} IS NULL`;
      if (operator === "is_empty") return empty;
      if (operator === "is_not_empty") return sql`NOT (${empty})`;
      if (operator === "any_of" || operator === "none_of") {
        if (input.type !== "select" || !Array.isArray(value) || !value.length)
          throw new ValidationError("Use a non-empty option list with this filter.");
        const values = value.map((item) => sql`${input.codec.parse(item)}`);
        const match = sql`coalesce(${expression} IN (${sql.join(values, sql`, `)}), false)`;
        return operator === "any_of" ? match : sql`NOT (${match})`;
      }
      const parsed = input.codec.parse(value);
      switch (operator) {
        case "eq":
        case "neq":
          break;
        case "contains":
          if (input.type !== "text" && input.type !== "url")
            throw new ValidationError("Contains requires text or URL values.");
          break;
        case "gt":
        case "gte":
        case "lt":
        case "lte":
          if (input.type !== "number" && input.type !== "date" && input.type !== "datetime")
            throw new ValidationError("Range filters require numbers or dates.");
          break;
      }
      return scalarPredicate(sql`${expression}`, operator, sql`${parsed}`);
    },
  };
}

/** Callers validate field/operator compatibility and supply typed, parsed SQL operands. */
export function scalarPredicate(
  expression: SQL,
  operator: Extract<FieldOperator, "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte">,
  value: SQL,
): SQL {
  switch (operator) {
    case "eq":
      return sql`${expression} IS NOT DISTINCT FROM ${value}`;
    case "neq":
      return sql`${expression} IS DISTINCT FROM ${value}`;
    case "contains":
      return sql`strpos(lower(${expression}), lower(${value})) > 0`;
    case "gt":
      return sql`${expression} > ${value}`;
    case "gte":
      return sql`${expression} >= ${value}`;
    case "lt":
      return sql`${expression} < ${value}`;
    case "lte":
      return sql`${expression} <= ${value}`;
  }
}

export function compileObjectPredicate(definition: ObjectDefinition, filter: ObjectPredicate): SQL {
  const field = objectField(definition, filter.fieldId, "filter");
  if (field.operators && !field.operators.includes(filter.operator))
    throw new ValidationError(`Field ${filter.fieldId} does not allow ${filter.operator}.`);
  if (!field.binding.predicate) throw new ValidationError("The field has no predicate binding.");
  return field.binding.predicate(filter.operator, filter.value);
}

export function compileObjectQuery<
  const Fields extends ObjectFields,
  const Keys extends readonly (keyof Fields & string)[],
>(
  definition: ObjectDefinition<Fields>,
  query: {
    readonly fieldIds: Keys;
    readonly filters?: readonly ObjectPredicate[];
    readonly sort?: { readonly fieldId: string; readonly direction: "asc" | "desc" } | null;
  },
) {
  const selection = objectProjection(definition, query.fieldIds);
  const where = and(
    ...(query.filters ?? []).map((filter) => compileObjectPredicate(definition, filter)),
  );
  let orderBy: SQL | undefined;
  if (query.sort) {
    const field = objectField(definition, query.sort.fieldId, "sort");
    const expression = field.binding.sort ?? field.binding.select;
    orderBy =
      query.sort.direction === "asc"
        ? sql`${expression} ASC NULLS LAST`
        : sql`${expression} DESC NULLS LAST`;
  }
  return { selection, where, orderBy };
}
