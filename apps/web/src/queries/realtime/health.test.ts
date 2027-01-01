import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { createRealtimeHealth } from "./health";
import { describe, expect, test, vi } from "bun:test";

describe("realtime health", () => {
  for (const outcome of [
    "live",
    "failed",
    "disconnected",
    "timeout",
    "closed",
    "replaced",
    "forbidden",
  ] as const)
    test(`a read fallback waiting for initial sync handles ${outcome} once`, async () => {
      vi.useFakeTimers();
      const health = createRealtimeHealth();
      const connection = health.open("org");
      connection.update({ socket: "connected" });
      const fallback = vi.fn();
      try {
        expect(health.deferReadFallback("org", fallback)).toBe(true);
        await advanceTimersAsync(249);
        expect(fallback).not.toHaveBeenCalled();
        if (outcome === "live") connection.update({ health: "fresh" });
        if (outcome === "failed") connection.update({ health: "stale" });
        if (outcome === "disconnected") connection.update({ socket: "disconnected" });
        if (outcome === "closed") connection.close();
        if (outcome === "replaced") health.open("org").update({ socket: "connected" });
        if (outcome === "forbidden") connection.update({ socket: "forbidden" });
        await advanceTimersAsync(1);
        const refresh = ["failed", "disconnected", "timeout"].includes(outcome);
        expect(fallback).toHaveBeenCalledTimes(refresh ? 1 : 0);
        connection.update({ health: "stale" });
        await advanceTimersAsync(250);
        expect(fallback).toHaveBeenCalledTimes(refresh ? 1 : 0);
      } finally {
        connection.close();
        vi.useRealTimers();
      }
    });

  test("read fallback waits for neither a connecting socket nor a reconnect sync", () => {
    const health = createRealtimeHealth();
    const connection = health.open("org");
    const fallback = vi.fn();
    expect(health.deferReadFallback("org", fallback)).toBe(false);
    connection.update({ socket: "connected", health: "fresh" });
    connection.update({ socket: "disconnected" });
    connection.update({ socket: "connected", health: "syncing" });
    expect(health.deferReadFallback("org", fallback)).toBe(false);
    expect(health.deferReadFallback("other", fallback)).toBe(false);
    expect(fallback).not.toHaveBeenCalled();
    connection.close();
  });

  test("read fallback may wait after reconnect until this connection first syncs", async () => {
    vi.useFakeTimers();
    const health = createRealtimeHealth();
    const connection = health.open("org");
    connection.update({ socket: "connected" });
    const first = vi.fn();
    const second = vi.fn();
    try {
      expect(health.deferReadFallback("org", first)).toBe(true);
      connection.update({ socket: "disconnected" });
      expect(first).toHaveBeenCalledTimes(1);
      connection.update({ socket: "connected" });
      expect(health.deferReadFallback("org", second)).toBe(true);
      connection.update({ health: "fresh" });
      await advanceTimersAsync(250);
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
      connection.update({ health: "syncing" });
      expect(health.deferReadFallback("org", second)).toBe(false);
    } finally {
      connection.close();
      vi.useRealTimers();
    }
  });

  for (const outcome of ["failure", "timeout"] as const)
    test(`read fallback unsubscribes before nested health notifications on ${outcome}`, async () => {
      vi.useFakeTimers();
      const health = createRealtimeHealth();
      const connection = health.open("org");
      connection.update({ socket: "connected" });
      const fallback = vi.fn(() => connection.update({ health: "stale" }));
      try {
        expect(health.deferReadFallback("org", fallback)).toBe(true);
        if (outcome === "failure") connection.update({ health: "stale" });
        await advanceTimersAsync(250);
        expect(fallback).toHaveBeenCalledTimes(1);
        connection.update({ health: "fresh" });
        connection.update({ health: "stale" });
        await advanceTimersAsync(250);
        expect(fallback).toHaveBeenCalledTimes(1);
      } finally {
        connection.close();
        vi.useRealTimers();
      }
    });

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
});
