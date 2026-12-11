import { createRealtimeHealth } from "./health";
import { describe, expect, test } from "bun:test";

describe("realtime health", () => {
  test("is live only after a connected socket has synced", () => {
    const health = createRealtimeHealth();
    const connection = health.open("org");
    expect(health.isLive("org")).toBe(false);
    connection.update({ socket: "connected" });
    expect(health.isLive("org")).toBe(false);
    connection.update({ health: "syncing" });
    connection.update({ health: "fresh" });
    expect(health.isLive("org")).toBe(true);
    expect(health.isLive("other")).toBe(false);
  });

  test.each(["disconnected", "connecting", "forbidden"] as const)(
    "a %s socket needs a new sync before it is live again",
    (socket) => {
      const health = createRealtimeHealth();
      const connection = health.open("org");
      connection.update({ socket: "connected", health: "fresh" });
      connection.update({ socket });
      expect(health.isLive("org")).toBe(false);
      connection.update({ socket: "connected" });
      expect(health.isLive("org")).toBe(false);
      connection.update({ health: "fresh" });
      expect(health.isLive("org")).toBe(true);
    },
  );

  test("stale health is not live", () => {
    const health = createRealtimeHealth();
    const connection = health.open("org");
    connection.update({ socket: "connected", health: "fresh" });
    connection.update({ health: "stale" });
    expect(health.liveOrganization()).toBeUndefined();
  });

  test("a replaced connection cannot change the current one", () => {
    const health = createRealtimeHealth();
    const first = health.open("first");
    const second = health.open("second");
    second.update({ socket: "connected", health: "fresh" });
    first.update({ socket: "disconnected" });
    first.close();
    expect(health.liveOrganization()).toBe("second");
    second.close();
    expect(health.liveOrganization()).toBeUndefined();
  });

  test("notifies subscribers when liveness can change", () => {
    const health = createRealtimeHealth();
    let calls = 0;
    const unsubscribe = health.subscribe(() => calls++);
    const connection = health.open("org");
    connection.update({ socket: "connected", health: "fresh" });
    unsubscribe();
    connection.close();
    expect(calls).toBe(2);
  });
});
