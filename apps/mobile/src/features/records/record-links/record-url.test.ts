import { calendarRecordURL } from "./record-url";
import { expect, test } from "bun:test";

test("calendar links open the existing scoped web calendar, never an unsupported mobile route", () => {
  const url = new URL(calendarRecordURL("org-one", "event-one", "https://workspace.example"));
  expect(url.pathname).toBe("/calendar");
  expect(url.searchParams.get("eventId")).toBe("event-one");
  expect(url.searchParams.get("workspaceId")).toBe("org-one");
  expect(() => calendarRecordURL("org-one", "event-one")).toThrow();
  expect(() => calendarRecordURL("org", "one", "https://user:secret@example.test")).toThrow();
});
