import { createBrowserPresenceActivity } from "./activity";
import { afterEach, expect, jest, test } from "bun:test";

afterEach(() => jest.useRealTimers());

function fixture(visibilityState: DocumentVisibilityState = "visible") {
  jest.useFakeTimers();
  let time = 0;
  const page = Object.assign(new EventTarget(), { visibilityState });
  const changes: string[] = [];
  const activity = createBrowserPresenceActivity({
    document: page,
    now: () => time,
    onChange: (value) => changes.push(value),
  });
  return {
    changes,
    page,
    activity,
    advance(ms: number) {
      time += ms;
      jest.advanceTimersByTime(ms);
    },
    visibility(value: DocumentVisibilityState) {
      page.visibilityState = value;
      page.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

test("a visible page starts active and becomes away at ten minutes", () => {
  const f = fixture();
  expect(f.changes).toEqual(["active"]);
  f.advance(599_999);
  expect(f.changes).toEqual(["active"]);
  f.advance(1);
  expect(f.changes).toEqual(["active", "away"]);
  f.activity.stop();
});

test("interactions extend the window without publishing repeated activity", () => {
  const f = fixture();
  f.advance(500_000);
  for (const type of ["pointerdown", "keydown", "touchstart", "scroll"])
    f.page.dispatchEvent(new Event(type));
  f.advance(100_000);
  expect(f.changes).toEqual(["active"]);
  f.advance(500_000);
  expect(f.changes).toEqual(["active", "away"]);
  f.page.dispatchEvent(new Event("keydown"));
  expect(f.changes).toEqual(["active", "away", "active"]);
  f.activity.stop();
  f.advance(600_000);
  f.page.dispatchEvent(new Event("scroll"));
  expect(f.changes).toEqual(["active", "away", "active"]);
});

test("returning to a visible page starts a fresh reading window after a long absence", () => {
  const f = fixture();
  f.visibility("hidden");
  f.page.dispatchEvent(new Event("touchstart"));
  expect(f.changes).toEqual(["active", "away"]);
  f.advance(1_200_000);
  expect(f.changes).toEqual(["active", "away"]);
  f.visibility("visible");
  expect(f.changes).toEqual(["active", "away", "active"]);
  f.advance(599_999);
  expect(f.changes).toEqual(["active", "away", "active"]);
  f.advance(1);
  expect(f.changes).toEqual(["active", "away", "active", "away"]);
  f.activity.stop();
});

test("opening a hidden page does not contribute active presence", () => {
  const f = fixture("hidden");
  expect(f.changes).toEqual(["away"]);
  f.activity.stop();
});

test("nested scroll activity is captured and its capture listener is removed on stop", () => {
  jest.useFakeTimers();
  let time = 0;
  const events = new EventTarget();
  const changes: string[] = [];
  const activity = createBrowserPresenceActivity({
    document: {
      visibilityState: "visible",
      addEventListener(type, listener, options) {
        if (type === "scroll") expect(options).toEqual({ passive: true, capture: true });
        events.addEventListener(type, listener, options);
      },
      removeEventListener(type, listener, options) {
        if (type === "scroll") expect(options).toBe(true);
        events.removeEventListener(type, listener, options);
      },
    },
    now: () => time,
    onChange: (value) => changes.push(value),
  });
  time = 600_000;
  jest.advanceTimersByTime(time);
  expect(changes).toEqual(["active", "away"]);
  events.dispatchEvent(new Event("scroll"));
  expect(changes).toEqual(["active", "away", "active"]);
  activity.stop();
  time += 600_000;
  jest.advanceTimersByTime(600_000);
  events.dispatchEvent(new Event("scroll"));
  expect(changes).toEqual(["active", "away", "active"]);
});
