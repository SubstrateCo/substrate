import { sampleRenderer, trackWindowEvents } from "./window-performance.ts";
import { expect, test, vi } from "bun:test";
import { EventEmitter } from "node:events";

test("a brief workspace restore between tray samples is visible even after a meeting opens", () => {
  const events = trackWindowEvents();
  const workspace = new EventEmitter();
  const meeting = new EventEmitter();
  events.watch(workspace, false);
  events.watch(meeting, true);
  meeting.emit("show");
  const before = events.snapshot();
  expect(before.everShown).toBe(false);
  workspace.emit("show");
  workspace.emit("hide");
  expect(events.snapshot()).toEqual({
    everShown: true,
    workspaceChanges: before.workspaceChanges + 2,
    meetingChanges: before.meetingChanges,
  });
});

test("renderer samples expire and ignore stale, subframe and non-metric data", async () => {
  const ipc = new EventEmitter();
  const mainFrame = {};
  const contents = {
    ipc,
    mainFrame,
    getOSProcessId: () => 42,
    send() {},
  };
  vi.useFakeTimers();
  try {
    const late = sampleRenderer(contents, 1);
    vi.advanceTimersByTime(500);
    expect(await late).toEqual({ pid: 42, activity: undefined });
    expect(ipc.listenerCount("performance:reply")).toBe(0);
    const current = sampleRenderer(contents, 2);
    const metrics = {
      surface: "workspace",
      pageAgeMs: 12000,
      inputAge: "<1m",
      runningAnimations: 2,
      longFrames: 1,
      longFrameMs: 64,
    } as const;
    ipc.emit("performance:reply", { senderFrame: mainFrame }, 1, { ...metrics, longFrames: 0 });
    ipc.emit("performance:reply", { senderFrame: {} }, 2, { ...metrics, longFrames: 3 });
    ipc.emit("performance:reply", { senderFrame: mainFrame }, 2, { ...metrics, title: "private" });
    expect(await current).toEqual({ pid: 42, activity: metrics });
  } finally {
    vi.useRealTimers();
  }
});
