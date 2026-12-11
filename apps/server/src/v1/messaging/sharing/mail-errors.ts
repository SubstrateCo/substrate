import { Schema } from "effect";

export class SharingMailPersistenceError extends Schema.TaggedError<
  SharingMailPersistenceError,
  { readonly brand: unique symbol }
>()("SharingMailPersistenceError", { cause: Schema.Defect() }) {}
