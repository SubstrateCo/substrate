import { trackRendererActivity } from "./renderer-activity.ts";
import { expect, test } from "bun:test";

function fixture(supported = true) {
  const window = new EventTarget();
  const document: EventTarget & {
    visibilityState: DocumentVisibilityState;
    hasFocus: () => boolean;
  } = Object.assign(new EventTarget(), {
    visibilityState: "visible" as const,
    hasFocus: (): boolean => true,
  });
  let now = 0;
  const records = new Map<string, (duration: number) => void>();
  let subscriptions = 0;
  const snapshot = trackRendererActivity({
    window,
    document,
    now: () => now,
    observe(type, record) {
      subscriptions++;
      if (supported) records.set(type, record);
      return supported;
    },
  });
  return {
    window,
    document,
    snapshot,
    records,
    subscriptions: () => subscriptions,
    at: (time: number) => {
      now = time;
    },
  };
}

test("same endpoint samples retain intervening focus and visibility changes", () => {
  const page = fixture();
  const before = page.snapshot();
  page.window.dispatchEvent(new Event("blur"));
  page.document.visibilityState = "hidden";
  page.document.hasFocus = () => false;
  page.document.dispatchEvent(new Event("visibilitychange"));
  expect(page.snapshot()).toMatchObject({
    documentVisible: false,
    documentFocused: false,
    documentChanges: 2,
  });
  page.document.visibilityState = "visible";
  page.document.hasFocus = () => true;
  page.document.dispatchEvent(new Event("visibilitychange"));
  page.window.dispatchEvent(new Event("focus"));
  expect(page.snapshot()).toMatchObject({
    documentVisible: before.documentVisible,
    documentFocused: before.documentFocused,
    documentChanges: 4,
  });
});

test("passive samples keep cumulative work with exactly two observer subscriptions", () => {
  const page = fixture();
  expect(page.snapshot()).toMatchObject({ longFrames: 0, longTasks: 0 });
  page.records.get("long-animation-frame")!(60.2);
  page.records.get("longtask")!(51.3);
  page.records.get("longtask")!(70.1);
  page.at(60_000);
  for (let i = 0; i < 20; i++) {
    expect(page.snapshot()).toMatchObject({
      pageAgeMs: 60_000,
      longFrames: 1,
      longFrameMs: 60,
      longTasks: 2,
      longTaskMs: 121,
    });
  }
  expect(page.subscriptions()).toBe(2);
});

test("unsupported observers report unknown rather than zero; synthetic input does not reset age", () => {
  const page = fixture(false);
  page.at(70_000);
  page.window.dispatchEvent(new Event("keydown"));
  expect(page.snapshot()).toMatchObject({
    inputAge: "none",
    longFrames: undefined,
    longFrameMs: undefined,
    longTasks: undefined,
    longTaskMs: undefined,
  });
});
