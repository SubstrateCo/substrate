import { Effect, type Option, Schema, Stream } from "effect";

class PaginationError extends Schema.TaggedError<
  PaginationError,
  { readonly brand: unique symbol }
>()("PaginationError", { cause: Schema.Defect() }) {}

export function paginate<T>(
  page: (cursor: string | undefined) => Promise<readonly [readonly T[], Option.Option<string>]>,
) {
  return Stream.paginate<string | undefined, T, PaginationError>(undefined, (cursor) =>
    Effect.tryPromise({
      try: () => page(cursor),
      catch: (cause) => new PaginationError({ cause }),
    }),
  ).pipe(
    // Async iterator callers handle the original provider or repository error.
    Stream.catch((error) => Stream.die(error.cause)),
    Stream.toAsyncIterable,
  );
}
