import { Schema } from "effect";

export class DeviceError extends Schema.TaggedError<
  DeviceError,
  { readonly brand: unique symbol }
>()("DeviceError", {
  code: Schema.String,
  message: Schema.String,
}) {}

export class StorageError extends Schema.TaggedError<
  StorageError,
  { readonly brand: unique symbol }
>()("StorageError", {
  cause: Schema.Defect(),
}) {}
