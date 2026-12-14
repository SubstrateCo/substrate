import { Schema } from "effect";

export class BackgroundWorkError extends Schema.TaggedError<
  BackgroundWorkError,
  { readonly brand: unique symbol }
>()("BackgroundWorkError", { cause: Schema.Defect() }) {}
