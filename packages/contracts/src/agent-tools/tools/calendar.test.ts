import { enabledStartupSkills } from "../skills/registry.ts";
import { leaseTools, type McpToolName } from "./registry.ts";
import { expect, test } from "bun:test";

const calendarToolNames: McpToolName[] = ["list_calendars", "list_calendar_events"];

test("calendar tools and skill are offered only while the calendar app is enabled", () => {
  for (const name of calendarToolNames) {
    expect(leaseTools("main", ["tasks"])).not.toContain(name);
    expect(leaseTools("main", ["calendar"])).toContain(name);
  }
  expect(enabledStartupSkills([]).map((skill) => skill.id)).not.toContain("substrate-calendar");
  expect(enabledStartupSkills(["calendar"]).map((skill) => skill.id)).toContain(
    "substrate-calendar",
  );
});
