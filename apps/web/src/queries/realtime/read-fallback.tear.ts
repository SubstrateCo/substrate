import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { createRealtimeHealth } from "./health";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { vi } from "bun:test";

type Phase = "waiting" | "initial" | "live" | "repair" | "offline" | "denied" | "failed";
type Action =
  | { op: "open"; org: string }
  | { op: "read"; org: string; count: number }
  | { op: "connect" | "disconnect" | "forbid" | "success" | "failure" | "sync" | "close" | "old" }
  | { op: "advance"; ms: number };

function open() {
  vi.useFakeTimers();
  const health = createRealtimeHealth();
  const handles = [health.open("org")];
  handles[0]!.update({ socket: "connected" });
  let current: { org: string; phase: Phase; succeeded: boolean } | undefined = {
    org: "org",
    phase: "initial",
    succeeded: false,
  };
  let now = 0;
  const receipts: {
    due: number;
    pending: boolean;
    expected: number;
    actual: number;
  }[] = [];

  // The oracle describes receipt obligations, not health-store fields or listener order.
  function retire(refresh: boolean) {
    for (const receipt of receipts) {
      if (!receipt.pending) continue;
      receipt.pending = false;
      if (refresh) receipt.expected++;
    }
  }

  function check() {
    for (const [id, receipt] of receipts.entries()) {
      assert(
        receipt.actual === receipt.expected,
        "receipt-fallback-budget",
        `Receipt ${id} at ${now}ms: expected ${receipt.expected}, got ${receipt.actual}`,
      );
    }
    const pending = receipts.filter((receipt) => receipt.pending).length;
    assert(vi.getTimerCount() <= pending, "receipt-timers-stay-bounded");
    for (const org of ["org", "other"]) {
      assert(
        health.isLive(org) === (current?.org === org && current.phase === "live"),
        "workspace-live-isolation",
      );
      assert(
        health.isOpen(org) === (current?.org === org && current.phase !== "denied"),
        "workspace-read-access",
      );
    }
  }

  return {
    async act(action: Action) {
      const tracked = () => handles.at(-1)!;
      if (action.op === "read") {
        const eligible = current?.org === action.org && current.phase === "initial";
        for (let i = 0; i < action.count; i++) {
          const receipt = { due: now + 250, pending: eligible, expected: 0, actual: 0 };
          receipts.push(receipt);
          const deferred = health.deferReadFallback(action.org, () => {
            receipt.actual++;
            // Nested notifications must not re-enter a completed receipt.
            tracked().update({});
          });
          assert(deferred === eligible, "only-first-sync-defers");
        }
      } else if (action.op === "advance") {
        now += action.ms;
        for (const receipt of receipts) {
          if (receipt.pending && receipt.due <= now) {
            receipt.pending = false;
            receipt.expected++;
          }
        }
        await advanceTimersAsync(action.ms, action.ms || 1);
      } else if (action.op === "open") {
        retire(false);
        current = { org: action.org, phase: "waiting", succeeded: false };
        handles.push(health.open(action.org));
      } else if (action.op === "old") {
        for (const previous of handles.slice(0, -1)) {
          previous.update({ socket: "connected", health: "fresh" });
          previous.update({ socket: "forbidden" });
          previous.close();
        }
      } else if (action.op === "close") {
        retire(false);
        current = undefined;
        tracked().close();
      } else if (current) {
        if (action.op === "connect") {
          current.phase = current.succeeded ? "repair" : "initial";
          tracked().update({ socket: "connected", health: "syncing" });
        } else if (action.op === "disconnect") {
          retire(true);
          current.phase = "offline";
          tracked().update({ socket: "disconnected" });
        } else if (action.op === "forbid") {
          retire(false);
          current.phase = "denied";
          tracked().update({ socket: "forbidden" });
        } else if (action.op === "success") {
          retire(false);
          current.succeeded = true;
          current.phase = "live";
          tracked().update({ health: "fresh" });
        } else if (action.op === "failure") {
          retire(true);
          current.phase = "failed";
          tracked().update({ health: "stale" });
        } else {
          current.phase = current.succeeded ? "repair" : "initial";
          tracked().update({ health: "syncing" });
        }
      }
      check();
      return null;
    },
    observe: () => ({
      phase: current?.phase,
      old: handles.length > 1,
    }),
    async close() {
      try {
        retire(false);
        current = undefined;
        handles.at(-1)!.close();
        await advanceTimersAsync(500, 500);
        check();
      } finally {
        vi.useRealTimers();
      }
    },
  };
}

type App = ReturnType<typeof open>;
const lifecycle = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, null, { lifecycle: typeof lifecycle }>({
  id: "read-fallback-lifecycle",
  hosts: { lifecycle },
  state: () => null,
  maxSteps: 24,
  choices(w) {
    const { phase, old } = w.snapshots.lifecycle;
    const actions = [
      choice<Action>({ op: "read", org: "org", count: 1 }, 4),
      choice<Action>({ op: "read", org: "org", count: 3 }, 2),
      choice<Action>({ op: "read", org: "other", count: 2 }),
      ...[1, 249, 250].map((ms) => choice<Action>({ op: "advance", ms }, 2)),
      ...["org", "other"].map((org) => choice<Action>({ op: "open", org })),
    ];
    if (old) actions.push(choice<Action>({ op: "old" }, 2));
    if (phase) {
      actions.push(choice<Action>({ op: "close" }));
      actions.push(choice<Action>({ op: "connect" }, 2));
      actions.push(choice<Action>({ op: "disconnect" }));
      actions.push(choice<Action>({ op: "forbid" }));
      if (["initial", "live", "repair", "failed"].includes(phase))
        for (const op of ["success", "failure", "sync"] as const)
          actions.push(choice<Action>({ op }, 2));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.lifecycle.send(action);
  },
});
