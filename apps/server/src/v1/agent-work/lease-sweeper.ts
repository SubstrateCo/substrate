import type { RealtimeHint } from "@substrate/contracts/realtime";
import {
  nextAgentSweepAt,
  sweepAgentLeases,
  sweepOfflineDevices,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop, systemTimers, type Timers } from "../../shared/wake-loop";

/** Agent activity is checked again this soon: a claim or heartbeat may start a lease or window. */
const agentActivityMs = 60_000;
/** Finds leases and desktops whose activity hint this instance missed. */
const leaseBackstopMs = 5 * 60_000;

/**
 * Ends the turns of hosts that went away and hints owners whose desktops went offline, when a
 * lease or an online window ends instead of every minute.
 */
export function createLeaseSweeper(deps: {
  db: Database;
  publish: CommittedPublisher;
  timers?: Timers;
}) {
  const { db, publish, timers = systemTimers } = deps;
  let devicesSweptAt = new Date(timers.now());
  const loop = createWakeLoop(
    async () => {
      const now = new Date(timers.now());
      const next = await nextAgentSweepAt(db, devicesSweptAt);
      if (!next || next > now) return next?.getTime();
      await publish(await sweepAgentLeases(db, now));
      await publish(await sweepOfflineDevices(db, devicesSweptAt, now));
      devicesSweptAt = now;
      return (await nextAgentSweepAt(db, now))?.getTime();
    },
    {
      backstopMs: leaseBackstopMs,
      timers,
      reportFailure: () => console.error("Lease sweep failed"),
    },
  );
  return {
    start: () => loop.start(),
    idle: () => loop.idle(),
    /** Called with every hint this instance publishes or receives. */
    changed(hints: readonly Pick<RealtimeHint, "domain">[]) {
      if (hints.some((hint) => hint.domain === "agent-work"))
        loop.wake(timers.now() + agentActivityMs);
    },
  };
}
