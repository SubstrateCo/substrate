import { ValidationError } from "../../../errors";
import { parseActivityCursor } from "./cursor";
import { expect, test } from "bun:test";

const id = "019bf892-4920-7000-8000-000000000001";

test("activity cursors reject malformed UUIDs and timestamps outside the Date range", () => {
  for (const cursor of [
    `0:${"-".repeat(36)}`,
    `0:${"a".repeat(36)}`,
    `8640000000000001:${id}`,
    `-8640000000000001:${id}`,
    `${Number.MAX_SAFE_INTEGER}:${id}`,
    `NaN:${id}`,
    `1.5:${id}`,
    ` :${id}`,
    `1e3:${id}`,
    `0xff:${id}`,
    `:${id}`,
    "nope",
  ]) {
    expect(() => parseActivityCursor(cursor)).toThrow(ValidationError);
  }
});

test("activity cursors retain epoch, pre-epoch and Date boundary timestamps", () => {
  for (const timestamp of [0, -1, 8640000000000000, -8640000000000000]) {
    const parsed = parseActivityCursor(`${timestamp}:${id}`);
    expect(parsed.createdAt.getTime()).toBe(timestamp);
    expect(parsed.id).toBe(id);
    expect(() => parsed.createdAt.toISOString()).not.toThrow();
  }
});
