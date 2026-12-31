import { countAnimations } from "./animation-counts.ts";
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
  events.overlayCreated();
  expect(events.snapshot()).toEqual({ ...before, overlayCreations: 1 });
  workspace.emit("show");
  workspace.emit("hide");
  expect(events.snapshot()).toEqual({
    everShown: true,
    workspaceChanges: before.workspaceChanges + 2,
    meetingChanges: before.meetingChanges,
    overlayCreations: 1,
  });
});

test("a twelve-bar toast is distinct from pulses and only fixed animation counts leave the page", () => {
  const toast = { playState: "running", animationName: "sonner-spin" } as const;
  expect(
    countAnimations([
      ...Array.from({ length: 12 }, () => toast),
      { playState: "paused", animationName: "pulse" },
      { playState: "finished", animationName: "spin" },
      { playState: "running", animationName: "pulse" },
      { playState: "running", animationName: "private-name" },
      { playState: "running", transitionProperty: "--private-property" },
      { playState: "running" },
    ]),
  ).toEqual({
    runningAnimations: 16,
    animationCounts: { pulse: 1, spin: 0, toastBars: 12, otherCss: 1, transition: 1, web: 1 },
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
      documentVisible: true,
      documentFocused: false,
      documentChanges: 2,
      runningAvatars: 3,
      editableFocused: false,
      imageCacheKiB: 148000,
      liveImageCacheKiB: 1200,
      imageCacheCount: 54,
      runningAnimations: 2,
      animationCounts: { pulse: 1, spin: 1, toastBars: 0, otherCss: 0, transition: 0, web: 0 },
      longFrames: 1,
      longFrameMs: 64,
      longTasks: 3,
      longTaskMs: 180,
    } as const;
    ipc.emit("performance:reply", { senderFrame: mainFrame }, 1, { ...metrics, longFrames: 0 });
    ipc.emit("performance:reply", { senderFrame: {} }, 2, { ...metrics, longFrames: 3 });
    ipc.emit("performance:reply", { senderFrame: mainFrame }, 2, {
      ...metrics,
      title: "private",
      animationCounts: { ...metrics.animationCounts, privateName: 1 },
    });
    expect(await current).toEqual({ pid: 42, activity: metrics });
  } finally {
    vi.useRealTimers();
  }
});
