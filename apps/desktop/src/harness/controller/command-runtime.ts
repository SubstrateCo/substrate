import type { HarnessErrorCode } from "@substrate/contracts/harness-runtime";

import { Cause, Effect, Exit, Fiber, Schema, Scope } from "effect";

export class HarnessCommandError extends Error {
  readonly code: HarnessErrorCode;
  constructor(code: HarnessErrorCode, message = "Harness command failed.") {
    super(message);
    this.name = "HarnessCommandError";
    this.code = code;
  }
}

export class HarnessOperationError extends Schema.TaggedError<
  HarnessOperationError,
  { readonly brand: unique symbol }
>()("HarnessOperationError", {
  cause: Schema.Defect(),
}) {}

export function operationError(cause: unknown) {
  return new HarnessOperationError({ cause });
}

export function attempt<A>(run: (signal: AbortSignal) => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: operationError });
}

export function unavailable() {
  return new HarnessCommandError(
    "harness-unavailable",
    "Harness unavailable. Verify your session and synchronize again.",
  );
}

export async function runScoped<A>(
  scope: Scope.Scope,
  task: Effect.Effect<A, HarnessCommandError>,
  workerScope?: Scope.Scope,
) {
  const fiber = Fiber.runIn(Effect.runFork(task), scope);
  if (workerScope) Fiber.runIn(fiber, workerScope);
  const exit = await Effect.runPromise(Fiber.await(fiber));
  if (Exit.isSuccess(exit)) return exit.value;
  if (Cause.hasInterrupts(exit.cause)) throw unavailable();
  throw Cause.squash(exit.cause);
}
