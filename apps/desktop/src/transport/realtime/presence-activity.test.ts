import { createDesktopPresenceActivity } from "./presence-activity.ts";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

test("native idle, lock, suspend and resume produce only coarse state changes", () => {
  let idle = 0;
  let locked = false;
  let poll = () => {};
  let cancelled = false;
  const monitor = Object.assign(new EventEmitter(), {
    getSystemIdleTime: () => idle,
    getSystemIdleState: () => (locked ? "locked" : "active"),
  });
  const changes: string[] = [];
  const stop = createDesktopPresenceActivity({
    powerMonitor: monitor,
    onChange: (activity) => changes.push(activity),
    schedule(callback) {
      poll = callback;
      return setInterval(callback, 15_000);
    },
    cancel(timer) {
      clearInterval(timer);
      cancelled = true;
    },
  });
  poll();
  idle = 599;
  poll();
  expect(changes).toEqual(["active"]);
  idle = 600;
  poll();
  expect(changes).toEqual(["active", "away"]);
  idle = 0;
  poll();
  monitor.emit("lock-screen");
  poll();
  expect(changes).toEqual(["active", "away", "active", "away"]);
  monitor.emit("unlock-screen");
  monitor.emit("suspend");
  poll();
  expect(changes.slice(-2)).toEqual(["active", "away"]);
  locked = true;
  monitor.emit("resume");
  expect(changes.at(-1)).toBe("away");
  locked = false;
  monitor.emit("unlock-screen");
  expect(changes.at(-1)).toBe("active");
  stop();
  monitor.emit("suspend");
  expect(changes.at(-1)).toBe("active");
  expect(cancelled).toBe(true);
  expect(monitor.eventNames()).toEqual([]);
});

test("starting while locked contributes away even when idle time is short", () => {
  const monitor = Object.assign(new EventEmitter(), {
    getSystemIdleTime: () => 0,
    getSystemIdleState: () => "locked",
  });
  const changes: string[] = [];
  const stop = createDesktopPresenceActivity({
    powerMonitor: monitor,
    onChange: (activity) => changes.push(activity),
  });
  expect(changes).toEqual(["away"]);
  stop();
});
