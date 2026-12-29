import { DeviceAuthority, HarnessAccessDenied } from "../../platform/authority.ts";
import { Effect, Exit, Fiber, Scope } from "effect";

/** A worker can survive a workspace switch. Queued commands cannot. */
export function createHarnessLifetime(
  authority: DeviceAuthority,
  owner: {
    identity: () => string | undefined;
    resetWorker: () => void;
    resetSync: () => void;
  },
) {
  let commands = Scope.makeUnsafe("parallel");
  let resources = Scope.makeUnsafe("parallel");
  let rechecking: Promise<void> | undefined;
  const retiring = new Set<Fiber.Fiber<void>>();

  function retire(scope: Scope.Closeable) {
    const fiber = Effect.runFork(Scope.close(scope, Exit.void));
    retiring.add(fiber);
    fiber.addObserver(() => retiring.delete(fiber));
  }

  function retireWorker() {
    rechecking = undefined;
    const previous = resources;
    resources = Scope.makeUnsafe("parallel");
    owner.resetWorker();
    retire(previous);
  }

  function cancelCommands() {
    rechecking = undefined;
    const previous = commands;
    commands = Scope.makeUnsafe("parallel");
    owner.resetSync();
    retire(previous);
  }

  function invalidate() {
    cancelCommands();
    retireWorker();
  }

  authority.onChange((reason) => {
    if (reason instanceof HarnessAccessDenied) return invalidate();
    if (reason !== "reconnect" || !owner.identity()) return cancelCommands();
    owner.resetSync();
    const check = authority.verify().then(
      (auth) => {
        if (rechecking !== check) return;
        rechecking = undefined;
        if (auth.identity !== owner.identity()) invalidate();
      },
      (error: Error) => {
        if (rechecking !== check) return;
        if (error instanceof HarnessAccessDenied) invalidate();
        else cancelCommands();
      },
    );
    rechecking = check;
  });

  function capture() {
    const worker = resources;
    const scope = commands;
    const ownsWorker = () => worker === resources;
    const active = () => ownsWorker() && scope === commands;
    async function waitForAccount() {
      while (active() && rechecking) await rechecking;
      return active();
    }
    return {
      ownsWorker,
      active,
      async assertCurrent(expected: string) {
        if (rechecking) await waitForAccount();
        if (!active() || owner.identity() !== expected) throw new Error("Session changed.");
      },
      ready: Effect.suspend(() =>
        rechecking ? Effect.promise(waitForAccount) : Effect.succeed(active()),
      ),
    };
  }

  return {
    capture,
    invalidate,
    retireWorker,
    disconnect() {
      invalidate();
      return Effect.runPromise(Effect.asVoid(Fiber.awaitAll([...retiring])));
    },
    get resources() {
      return resources;
    },
    get commands() {
      return commands;
    },
  };
}
