import { hasAudibleAudio, idleCallReducer, idlePromptDeadline } from "./idle-call";
import type { IdleCallState } from "./idle-call";
import { expect, test } from "bun:test";

test("audio energy detects RMS at and above the audible threshold, not below it", () => {
  const previous = [{ id: "audio", energy: 0, duration: 0 }];
  for (const [rms, audible] of [
    [0.019, false],
    [0.02, true],
    [0.03, true],
  ] as const)
    expect(hasAudibleAudio(previous, [{ id: "audio", energy: rms ** 2, duration: 1 }])).toBe(
      audible,
    );
});

test("new ids, backwards counters, and intervals without sample duration are ignored", () => {
  const previous = [{ id: "audio", energy: 1, duration: 10 }];
  expect(hasAudibleAudio(previous, [{ id: "new", energy: 100, duration: 11 }])).toBe(false);
  expect(hasAudibleAudio(previous, [{ id: "audio", energy: 0.5, duration: 11 }])).toBe(false);
  expect(hasAudibleAudio(previous, [{ id: "audio", energy: 2, duration: 9 }])).toBe(false);
  expect(hasAudibleAudio(previous, [{ id: "audio", energy: 2, duration: 10 }])).toBe(false);
});

test("any audible source keeps the call active", () => {
  expect(
    hasAudibleAudio(
      [
        { id: "quiet", energy: 0, duration: 0 },
        { id: "voice", energy: 2, duration: 5 },
      ],
      [
        { id: "quiet", energy: 0, duration: 5 },
        { id: "voice", energy: 2.02, duration: 10 },
      ],
    ),
  ).toBe(true);
});

test("silence prompts only after ten minutes, then expires at the sixty-second deadline", () => {
  const active: IdleCallState = { phase: "active", lastActivityAt: 1_000 };
  expect(idleCallReducer(active, { type: "sample", audible: false, now: 600_999 })).toEqual(active);
  const prompt = idleCallReducer(active, { type: "sample", audible: false, now: 601_000 });
  expect(prompt).toEqual({ phase: "prompt", deadline: 661_000 });
  expect(idlePromptDeadline(active)).toBeNull();
  expect(idlePromptDeadline(prompt)).toBe(661_000);
  expect(idleCallReducer(prompt, { type: "sample", audible: false, now: 660_999 })).toEqual(prompt);
  expect(idleCallReducer(prompt, { type: "sample", audible: false, now: 661_000 })).toEqual({
    phase: "expired",
  });
});

test("audible samples refresh activity and dismiss an open prompt", () => {
  for (const state of [
    { phase: "active", lastActivityAt: 0 },
    { phase: "prompt", deadline: 660_000 },
  ] satisfies IdleCallState[])
    expect(idleCallReducer(state, { type: "sample", audible: true, now: 620_000 })).toEqual({
      phase: "active",
      lastActivityAt: 620_000,
    });
});

test("staying restarts the idle window only from a prompt", () => {
  expect(
    idleCallReducer({ phase: "prompt", deadline: 660_000 }, { type: "stay", now: 630_000 }),
  ).toEqual({
    phase: "active",
    lastActivityAt: 630_000,
  });
  const active: IdleCallState = { phase: "active", lastActivityAt: 0 };
  expect(idleCallReducer(active, { type: "stay", now: 630_000 })).toEqual(active);
});

test("expiry is terminal for samples and confirmation, but reset starts a new idle window", () => {
  const expired: IdleCallState = { phase: "expired" };
  expect(idleCallReducer(expired, { type: "sample", audible: true, now: 700_000 })).toEqual(
    expired,
  );
  expect(idleCallReducer(expired, { type: "stay", now: 700_000 })).toEqual(expired);
  for (const state of [
    { phase: "active", lastActivityAt: 0 },
    { phase: "prompt", deadline: 660_000 },
    expired,
  ] satisfies IdleCallState[])
    expect(idleCallReducer(state, { type: "reset", now: 700_000 })).toEqual({
      phase: "active",
      lastActivityAt: 700_000,
    });
});
