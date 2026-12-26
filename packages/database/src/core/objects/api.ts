import type { EntityType } from "@substrate/contracts/records";

import type { AnyColumn, SQL } from "drizzle-orm";

export type ObjectIdentity =
  | { readonly kind: "builtin"; readonly key: string }
  | { readonly kind: "table"; readonly tableId: string };

export type FieldOperator =
  | "eq"
  | "neq"
  | "contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "any_of"
  | "none_of"
  | "is_empty"
  | "is_not_empty";

export interface FieldCodec<Value = unknown> {
  // oxlint-disable-next-line deslop/no-unknown-parameters -- This is the field-level parsing boundary.
  parse(value: unknown): Value;
  equals(before: Value, after: Value): boolean;
}

// oxlint-disable-next-line deslop/no-unsafe-dictionary-type -- Definition-specific codecs own heterogeneous field values.
export type ObjectRecord = Record<string, unknown>;

/** Bindings are supplied by trusted code, never resolved as SQL identifiers from metadata. */
export interface FieldBinding<
  Value = unknown,
  Selection extends AnyColumn | SQL = AnyColumn | SQL,
> {
  readonly key: string;
  readonly partition: string;
  /** Native producers publish either private scalar patches or field names only. */
  readonly events?: "scalar" | "changed";
  readonly select: Selection;
  // oxlint-disable-next-line deslop/no-unsafe-dictionary-type -- A native binding resolves and decodes its own storage key.
  readonly read: (record: Readonly<ObjectRecord>) => Value;
  // oxlint-disable-next-line deslop/no-unknown-parameters -- Bindings parse operands through their field codec.
  readonly predicate?: (operator: FieldOperator, value: unknown) => SQL;
  readonly sort?: SQL;
}

/** Relationship descriptions share the field's cardinality and its native storage binding. */
export interface ObjectReference {
  readonly target:
    | { readonly type: "entities"; readonly types: readonly EntityType[] }
    | { readonly type: "table"; readonly tableId: string };
  readonly inverse: string;
  readonly inverseName?: string;
}

export interface ObjectField<Value = unknown, Selection extends AnyColumn | SQL = AnyColumn | SQL> {
  readonly owner: string;
  readonly label: string;
  readonly description?: string;
  readonly type: string;
  readonly cardinality: "one" | "many";
  readonly reference?: ObjectReference;
  readonly operations: readonly ("read" | "write" | "filter" | "sort")[];
  readonly operators?: readonly FieldOperator[];
  readonly protected?: boolean;
  readonly codec: FieldCodec<Value>;
  readonly binding: FieldBinding<Value, Selection>;
  title?(value: Value): string;
}

export type ObjectFields = Readonly<Record<string, ObjectField>>;
export type ObjectValues<Fields extends ObjectFields> = {
  [Key in keyof Fields]: ReturnType<Fields[Key]["codec"]["parse"]>;
};
export type ObjectWritableValues<Fields extends ObjectFields> = {
  [
    Key in keyof Fields as Fields[Key] extends { readonly protected: true }
      ? never
      : "write" extends Fields[Key]["operations"][number]
        ? Key
        : never
  ]: ReturnType<Fields[Key]["codec"]["parse"]>;
};

export interface ObjectDefinition<Fields extends ObjectFields = ObjectFields> {
  readonly organizationId: string;
  readonly identity: ObjectIdentity;
  readonly revision: number;
  readonly fields: Fields;
  readonly primaryFieldId?: string;
}

export interface ObjectPredicate {
  readonly fieldId: string;
  readonly operator: FieldOperator;
  readonly value?: unknown;
}

export interface ObjectChange<Value = unknown> {
  readonly fieldId: string;
  readonly partition: string;
  readonly before: Value;
  readonly after: Value;
}
