import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { watchNotificationTray } from "./tray";
import { expect, mock, test } from "bun:test";

function browser(permission = "granted") {
  const postMessage = mock((message: { type: "SYNC_NOTIFICATIONS" }) => message);
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const serviceWorker = Object.assign(new EventTarget(), { controller: { postMessage } });
  const globals = {
    navigator: { serviceWorker },
    document: Object.assign(new EventTarget(), { hidden: false }),
    window: Object.assign(new EventTarget(), {
      Notification: { permission },
      setTimeout: (run: () => void) => {
        timers.set(++nextTimer, run);
        return nextTimer;
      },
      clearTimeout: (id: number) => timers.delete(id),
    }),
    Notification: { permission },
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  return {
    postMessage,
    flush() {
      const pending = [...timers.values()];
      timers.clear();
      for (const run of pending) run();
    },
    restore() {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

function change(
  domain: "attention" | "notifications" | "agent-work",
): Extract<RealtimeUpdate, { type: "change" }> {
  return {
    type: "change",
    version: 1,
    id: crypto.randomUUID(),
    organizationId: "current",
    workOrganizationId: "other",
    domain,
  };
}

test("foreign workspace attention syncs displayed push notifications and coalesces its notification echo", () => {
  const b = browser();
  const tray = watchNotificationTray();
  try {
    b.flush();
    b.postMessage.mockClear();
    tray?.receive(change("attention"));
    b.flush();
    expect(b.postMessage.mock.calls).toEqual([[{ type: "SYNC_NOTIFICATIONS" }]]);
    b.postMessage.mockClear();
    tray?.receive(change("attention"));
    tray?.receive(change("notifications"));
    b.flush();
    expect(b.postMessage.mock.calls).toEqual([[{ type: "SYNC_NOTIFICATIONS" }]]);
    b.postMessage.mockClear();
    tray?.receive({ ...change("agent-work"), scope: "activity" });
    b.flush();
    expect(b.postMessage.mock.calls).toEqual([]);
    tray?.receive(change("attention"));
    tray?.stop();
    b.flush();
    expect(b.postMessage.mock.calls).toEqual([]);
  } finally {
    tray?.stop();
    b.restore();
  }
});

test("attention does not sync the push tray without notification permission", () => {
  const b = browser("denied");
  const tray = watchNotificationTray();
  try {
    tray?.receive(change("attention"));
    b.flush();
    expect(b.postMessage.mock.calls).toEqual([]);
  } finally {
    tray?.stop();
    b.restore();
  }
});
