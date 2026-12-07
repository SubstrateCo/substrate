import { arrivedLive } from "./arrived-live.ts";
import { describe, expect, test } from "bun:test";

describe("arrivedLive", () => {
  const mountedAt = Date.parse("2026-12-06T12:00:00.000Z");

  test("animates an item created while the view was open", () => {
    expect(arrivedLive(mountedAt, "2026-12-06T12:00:09.999Z")).toBe(true);
  });

  test("animates an item created just before mount, such as a send that raced the view", () => {
    expect(arrivedLive(mountedAt, new Date(mountedAt - 9_999))).toBe(true);
  });

  test("never animates history from outside the 10 second window", () => {
    expect(arrivedLive(mountedAt, "2026-12-06T11:59:50.000Z")).toBe(false);
    expect(arrivedLive(mountedAt, "2026-12-06T12:00:10.000Z")).toBe(false);
  });
});
