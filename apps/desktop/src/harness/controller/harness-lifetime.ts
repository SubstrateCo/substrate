import {
  DesktopSessionAuthority,
  HarnessAccessDenied,
} from "../../session/desktop-session-authority.ts";
import { Effect, Exit, Scope } from "effect";

/** A worker can survive a workspace switch. Queued renderer commands cannot. */
export function createHarnessLifetime(
  authority: DesktopSessionAuthority,
  owner: {
    identity: () => string | undefined;
    resetWorker: () => void;
    resetSync: () => void;
  },
) {
  let commands = Scope.makeUnsafe("parallel");
  let resources = Scope.makeUnsafe("parallel");
  let rechecking: Promise<void> | undefined;

  function retireWorker() {
    rechecking = undefined;
    const previous = resources;
    resources = Scope.makeUnsafe("parallel");
    owner.resetWorker();
    Effect.runFork(Scope.close(previous, Exit.void));
  }

  function cancelCommands() {
    rechecking = undefined;
    const previous = commands;
    commands = Scope.makeUnsafe("parallel");
    owner.resetSync();
    Effect.runFork(Scope.close(previous, Exit.void));
  }

  function disconnect() {
    cancelCommands();
    retireWorker();
  }

  authority.onChange((reason) => {
    if (reason instanceof HarnessAccessDenied) return disconnect();
    if (reason !== "reconnect" || !owner.identity()) return cancelCommands();
    // Share the agent service's fresh session read. A newer hint supersedes this check.
    owner.resetSync();
    const check = authority.verify().then(
      (auth) => {
        if (rechecking !== check) return;
        rechecking = undefined;
        if (auth.identity !== owner.identity()) disconnect();
      },
      (error: Error) => {
        if (rechecking !== check) return;
        if (error instanceof HarnessAccessDenied) disconnect();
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
    retireWorker,
    disconnect,
    get resources() {
      return resources;
    },
    get commands() {
      return commands;
    },
  };
}
