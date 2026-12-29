import { Effect, Schema } from "effect";

export class BackgroundWorkError extends Schema.TaggedError<
  BackgroundWorkError,
  { readonly brand: unique symbol }
>()("BackgroundWorkError", { cause: Schema.Defect() }) {}

export function tryBackgroundWork<A>(work: (signal: AbortSignal) => PromiseLike<A>) {
  return Effect.tryPromise({ try: work, catch: (cause) => new BackgroundWorkError({ cause }) });
}
