import { defineMachine } from "@substrate/contracts/state-machine";

const open = ["idle", "syncing", "live", "degraded", "revoked"] as const;

/**
 * How far the cache can be trusted. Rechecks, reconciliations and batched refreshes run as
 * queued work beside these states; only their outcomes move the machine.
 */
export const realtimeSyncMachine = defineMachine({
  states: [...open, "disposed"],
  terminal: ["disposed"],
  events: {
    ready: { from: open, to: "syncing" },
    synced: { from: ["syncing"], to: "live" },
    syncFailed: { from: ["syncing"], to: "degraded" },
    // A sync in progress decides the state; background outcomes wait for it.
    reconciled: { from: ["idle", "live", "degraded"], to: "live" },
    failed: { from: ["idle", "live", "degraded"], to: "degraded" },
    forbidden: { from: open, to: "revoked" },
    dispose: { from: open, to: "disposed" },
  },
});

export type RealtimeSyncState = (typeof realtimeSyncMachine.states)[number];
export type RealtimeSyncEvent = keyof typeof realtimeSyncMachine.events;
