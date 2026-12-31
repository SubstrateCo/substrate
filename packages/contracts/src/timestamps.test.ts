import { notificationPosition } from "./context/notification-groups.ts";
import { expect, test } from "bun:test";

const organizationId = "00000000-0000-4000-8000-000000000001";

test("notification cursor normalization retains PostgreSQL microsecond precision", () => {
  const position = (at: string) => notificationPosition(JSON.stringify({ at, id: organizationId }));
  expect(position("2026-11-22T16:00:00.000001-05:00").at).toBe("2026-11-22T21:00:00.000001Z");
  expect(position("2026-11-22T21:00:00.000002Z").at).toBe("2026-11-22T21:00:00.000002Z");
});
