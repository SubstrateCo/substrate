import { enabledStartupSkills } from "../skills/index.ts";
import { leaseTools, mcpTools, type McpToolName } from "./index.ts";
import { expect, test } from "bun:test";

const calendarToolNames: McpToolName[] = [
  "list_calendars",
  "list_calendar_events",
  "get_calendar_event",
];
const events = mcpTools.list_calendar_events.input;

test("calendar tools and skill are offered only while the calendar app is enabled", () => {
  for (const session of ["main", "helper"] as const) {
    for (const name of calendarToolNames) {
      expect(leaseTools(session, ["tasks"])).not.toContain(name);
      expect(leaseTools(session, ["calendar"])).toContain(name);
    }
  }
  expect(enabledStartupSkills([]).map((skill) => skill.id)).not.toContain("substrate-calendar");
  expect(enabledStartupSkills(["calendar"]).map((skill) => skill.id)).toContain(
    "substrate-calendar",
  );
});

test("an event period must move forward and last at most 42 days", () => {
  const from = "2026-11-30T00:00:00-05:00";
  expect(events.safeParse({ from, until: "2026-12-01T00:00:00-05:00" }).success).toBe(true);
  expect(events.safeParse({ from, until: from }).success).toBe(false);
  expect(events.safeParse({ from, until: "2026-11-29T00:00:00-05:00" }).success).toBe(false);
  expect(events.safeParse({ from, until: "2027-01-11T05:00:00Z" }).success).toBe(true);
  expect(events.safeParse({ from, until: "2027-01-11T05:00:01Z" }).success).toBe(false);
  expect(events.safeParse({ from: "tomorrow", until: "2026-12-01T00:00:00Z" }).success).toBe(false);
});

test("a local offset becomes UTC, and an empty calendar list or query is refused", () => {
  const range = { from: "2026-11-30T00:00:00-05:00", until: "2026-12-01T00:00:00-05:00" };
  expect(events.parse(range)).toMatchObject({
    from: "2026-11-30T05:00:00.000Z",
    until: "2026-12-01T05:00:00.000Z",
  });
  expect(events.safeParse({ ...range, calendarEntityIds: [] }).success).toBe(false);
  expect(events.safeParse({ ...range, query: "  " }).success).toBe(false);
  expect(events.safeParse({ ...range, organizationId: "org" }).success).toBe(false);
});
