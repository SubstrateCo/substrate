import { Effect, type Option, Schema, Stream } from "effect";

class PaginationError extends Schema.TaggedError<
  PaginationError,
  { readonly brand: unique symbol }
>()("PaginationError", { cause: Schema.Defect() }) {}

export function paginate<T, Cursor = string>(
  page: (cursor: Cursor | undefined) => Promise<readonly [readonly T[], Option.Option<Cursor>]>,
  initial?: Cursor,
) {
  return Stream.paginate<Cursor | undefined, T, PaginationError>(initial, (cursor) =>
    Effect.tryPromise({
      try: () => page(cursor),
      catch: (cause) => new PaginationError({ cause }),
    }),
  );
}

export async function collectPages<T>(pages: Stream.Stream<T, PaginationError>) {
  try {
    return await Effect.runPromise(Stream.runCollect(pages));
  } catch (error) {
    throw error instanceof PaginationError ? error.cause : error;
  }
}

export async function* iteratePages<T>(pages: Stream.Stream<T, PaginationError>) {
  try {
    yield* Stream.toAsyncIterable(pages);
  } catch (error) {
    throw error instanceof PaginationError ? error.cause : error;
  }
}
