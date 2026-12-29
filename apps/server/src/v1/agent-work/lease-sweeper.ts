import type { RealtimeHint } from "@substrate/contracts/realtime";
import {
  nextAgentSweepAt,
  sweepAgentLeases,
  sweepOfflineDevices,
  type Database,
} from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect } from "effect";

/** Agent activity is checked again this soon: a claim or heartbeat may start a lease or window. */
const agentActivityMs = 60_000;
/** Finds leases and desktops whose activity hint this instance missed. */
const leaseBackstopMs = 5 * 60_000;

/**
 * Ends the turns of hosts that went away and hints owners whose desktops went offline, when a
 * lease or an online window ends instead of every minute.
 */
export const createLeaseSweeper = Effect.fn("createLeaseSweeper")(function* (deps: {
  db: Database;
  publish: CommittedPublisher;
}) {
  const { db, publish } = deps;
  const clock = yield* Clock.Clock;
  let devicesSweptAt = new Date(clock.currentTimeMillisUnsafe());
  const loop = yield* createWakeLoop(
    Effect.tryPromise({
      try: async () => {
        const now = new Date(clock.currentTimeMillisUnsafe());
        const { next, lease, devices } = await nextAgentSweepAt(db, devicesSweptAt);
        if (!next || next > now) return next?.getTime();
        if (lease && lease <= now) await publish(await sweepAgentLeases(db, now));
        if (devices && devices <= now) {
          await publish(await sweepOfflineDevices(db, devicesSweptAt, now));
          devicesSweptAt = now;
        }
        return (await nextAgentSweepAt(db, devicesSweptAt)).next?.getTime();
      },
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs: leaseBackstopMs,
      reportFailure: () => console.error("Lease sweep failed"),
    },
  );
  return {
    idle: loop.idle,
    /** Called with every hint this instance publishes or receives. */
    changed(hints: readonly Pick<RealtimeHint, "domain">[]) {
      return hints.some((hint) => hint.domain === "agent-work")
        ? loop.wake(clock.currentTimeMillisUnsafe() + agentActivityMs)
        : Effect.void;
    },
  };
});
