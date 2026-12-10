import { Schema } from "effect";

export class PushTransportError extends Schema.TaggedError<
  PushTransportError,
  { readonly brand: unique symbol }
>()("PushTransportError", { cause: Schema.Defect() }) {}
