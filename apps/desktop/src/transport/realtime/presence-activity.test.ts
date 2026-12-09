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
  locked = true;
  monitor.emit("lock-screen");
  poll();
  expect(changes).toEqual(["active", "away", "active", "away"]);
  locked = false;
  monitor.emit("unlock-screen");
  monitor.emit("suspend");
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

test("a lock or suspend reported late after wake does not hold away once the user is back", () => {
  // Windows 11 can run the lock and suspend handlers after the wake handlers.
  let poll = () => {};
  const monitor = Object.assign(new EventEmitter(), {
    getSystemIdleTime: () => 0,
    getSystemIdleState: () => "active",
  });
  const changes: string[] = [];
  const stop = createDesktopPresenceActivity({
    powerMonitor: monitor,
    onChange: (activity) => changes.push(activity),
    schedule(callback) {
      poll = callback;
      return setInterval(callback, 15_000);
    },
  });
  monitor.emit("resume");
  monitor.emit("unlock-screen");
  monitor.emit("lock-screen");
  monitor.emit("suspend");
  expect(changes).toEqual(["active", "away"]);
  poll();
  expect(changes).toEqual(["active", "away", "active"]);
  stop();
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
