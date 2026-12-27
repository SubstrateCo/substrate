import { ValidationError } from "../../errors";
import { parseArchivedTaskCursor } from "./cursor";
import { expect, test } from "bun:test";

const id = "019bf892-4920-7000-8000-000000000001";

test("archived task cursors reject invalid dates and UUIDs before SQL casts", () => {
  for (const cursor of [
    `2026-02-31T12:00:00.123456Z|${id}`,
    `2026-02-29T12:00:00.123456Z|${id}`,
    `2026-13-01T12:00:00.123456Z|${id}`,
    `2026-12-01T25:00:00.123456Z|${id}`,
    `0000-01-01T00:00:00.000000Z|${id}`,
    `2026-12-01T12:00:00.123456Z|${"-".repeat(36)}`,
    `2026-12-01T12:00:00.123456Z|${"a".repeat(36)}`,
    `2026-12-01T12:00:00.123Z|${id}`,
    "nope",
  ]) {
    expect(() => parseArchivedTaskCursor(cursor)).toThrow(ValidationError);
  }
});

test("archived task cursors preserve microseconds and the identifier used to break ties", () => {
  for (const archivedAt of [
    "0001-01-01T00:00:00.000000Z",
    "2024-02-29T00:00:00.000001Z",
    "9999-12-31T23:59:59.999999Z",
  ]) {
    expect(parseArchivedTaskCursor(`${archivedAt}|${id}`)).toEqual({ archivedAt, id });
  }
});
