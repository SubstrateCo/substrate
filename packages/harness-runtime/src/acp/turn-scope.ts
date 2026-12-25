import { HarnessError } from "../errors.ts";
import { nativeCall } from "../native.ts";
import type { diagnosticLog } from "./connection/diagnostics.ts";
import type { AcpPromptResult } from "./driver.ts";
import { promptError } from "./requests/request-errors.ts";
import { Deferred, Effect, FiberSet, type Fiber, type Scope } from "effect";

export interface TurnScope {
  readonly done: Deferred.Deferred<AcpPromptResult, HarnessError>;
  readonly run: <A>(task: Effect.Effect<A>) => Fiber.Fiber<A>;
  readonly deadline: (milliseconds: number, expire: () => void) => Fiber.Fiber<void>;
}

/** Per-turn fiber set and completion deferred, scoped to a running prompt. */
const makeTurnScope = Effect.fnUntraced(function* (): Effect.fn.Return<
  TurnScope,
  never,
  Scope.Scope
> {
  const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
  const tasks = yield* FiberSet.make();
  const run = yield* FiberSet.runtime(tasks)();
  return {
    done,
    run,
    deadline: (milliseconds, expire) =>
      run(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire)))),
  };
});

export function runTurnPrompt<T extends TurnScope, R>(options: {
  hasTurn: () => boolean;
  create: (scope: TurnScope) => T;
  register: (turn: T) => void;
  isCurrent: (turn: T) => boolean;
  clear: (turn: T) => void;
  log: ReturnType<typeof diagnosticLog>;
  send: (signal: AbortSignal) => Promise<R>;
  onSuccess: (turn: T, response: R) => void;
  onFailure: (turn: T, error: HarnessError) => void;
}) {
  return Effect.gen(function* () {
    if (options.hasTurn())
      return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
    const turn = options.create(yield* makeTurnScope());
    options.register(turn);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (options.isCurrent(turn)) options.clear(turn);
      }),
    );
    options.log("acp.turn.started", { level: "info" });
    turn.run(
      nativeCall(options.send).pipe(
        Effect.match({
          onSuccess: (response) => options.onSuccess(turn, response),
          onFailure: (error) => options.onFailure(turn, promptError(error)),
        }),
      ),
    );
    return yield* Deferred.await(turn.done);
  }).pipe(Effect.scoped);
}

export function cancelTimer(timer: Fiber.Fiber<void> | undefined): undefined {
  timer?.interruptUnsafe();
  return undefined;
}

export function markCancelling(turn: {
  cancelled: boolean;
  cancelling?: boolean;
  quiet?: Fiber.Fiber<void>;
}) {
  turn.cancelled = true;
  turn.cancelling = true;
  turn.quiet = cancelTimer(turn.quiet);
}

export const delegatedCancelError = () =>
  new HarnessError("request-cancelled", "Interrupted before delegated work settled.");

export const subagentTimeoutError = () =>
  new HarnessError("timeout", "Timed out waiting for subagents to finish.");
