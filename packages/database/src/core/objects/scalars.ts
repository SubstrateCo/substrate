import type { FieldCodec } from "./api";

export function fieldCodec<Value>(
  // oxlint-disable-next-line deslop/no-unknown-parameters -- A codec parses values at the field boundary.
  parse: (value: unknown) => Value,
  equals: (before: Value, after: Value) => boolean = Object.is,
): FieldCodec<Value> {
  return { parse, equals };
}

export function nullableCodec<Value>(codec: FieldCodec<Value>): FieldCodec<Value | null> {
  return fieldCodec(
    (value) => (value === null ? null : codec.parse(value)),
    (before, after) =>
      before === null || after === null ? before === after : codec.equals(before, after),
  );
}
