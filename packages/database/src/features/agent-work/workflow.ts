import { Cause, Data, Effect, Exit } from "effect";

export class WorkFailure extends Data.TaggedError("WorkFailure")<{ cause: unknown }> {}

export function failWork(cause: unknown) {
  return Effect.fail(new WorkFailure({ cause }));
}

/** A Drizzle query is a lazy thenable. Once submitted, wait for it to settle
 * before returning the connection to the surrounding transaction. */
export function step<A>(query: () => PromiseLike<A>) {
  return Effect.uninterruptible(
    Effect.tryPromise({ try: query, catch: (cause) => new WorkFailure({ cause }) }),
  );
}

/** Restore the repository's public errors at the Promise boundary. */
export async function runWorkflow<A, E>(program: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.squash(exit.cause);
  throw error instanceof WorkFailure ? error.cause : error;
}

export function workflow<Args extends unknown[], A, E>(
  program: (...args: Args) => Effect.Effect<A, E>,
) {
  return (...args: Args) => runWorkflow(program(...args));
}
