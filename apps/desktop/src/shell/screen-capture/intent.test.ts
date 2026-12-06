import { createScreenCaptureIntent } from "./intent.ts";
import { describe, expect, test } from "bun:test";

describe("screen capture intent", () => {
  test("permits one request and requires that permission before the display handler", () => {
    const intent = createScreenCaptureIntent<object>();
    const frame = {};
    const permissionBeforeIntent = intent.permit(frame);
    expect(permissionBeforeIntent).toBe(false);
    expect(intent.begin(frame)).toBe(true);
    expect(intent.take(frame)).toBe(false);
    expect(intent.permit(frame)).toBe(true);
    const repeatedPermission = intent.permit(frame);
    expect(repeatedPermission).toBe(false);
    expect(intent.take(frame)).toBe(true);
    const repeatedCapture = intent.take(frame);
    expect(repeatedCapture).toBe(false);
    expect(intent.permit(frame)).toBe(false);
  });

  test("another frame cannot consume or replace the intent", () => {
    const intent = createScreenCaptureIntent<object>();
    const frame = {};
    intent.begin(frame);
    expect(intent.begin({})).toBe(false);
    expect(intent.permit({})).toBe(false);
    expect(intent.permit(frame)).toBe(true);
    expect(intent.take({})).toBe(false);
    expect(intent.take(frame)).toBe(true);
  });

  test("a frame can retry when its earlier request never reached the display handler", () => {
    const intent = createScreenCaptureIntent<object>();
    const frame = {};
    intent.begin(frame);
    intent.permit(frame);
    expect(intent.begin(frame)).toBe(true);
    expect(intent.take(frame)).toBe(false);
    expect(intent.permit(frame)).toBe(true);
    expect(intent.take(frame)).toBe(true);
  });

  test("expired and lifecycle-cancelled intents cannot permit or grant capture", () => {
    let now = 0;
    const intent = createScreenCaptureIntent<object>(() => now);
    const frame = {};
    intent.begin(frame);
    intent.permit(frame);
    now = 5_000;
    expect(intent.take(frame)).toBe(false);
    expect(intent.permit(frame)).toBe(false);
    expect(intent.begin(frame)).toBe(true);
    intent.permit(frame);
    intent.cancel();
    expect(intent.take(frame)).toBe(false);
    expect(intent.permit(frame)).toBe(false);
    expect(intent.begin(frame)).toBe(true);
  });
});
