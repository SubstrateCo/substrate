import { appSection } from "../defaults.ts";
import { enabledStartupSkills } from "./registry.ts";
import { expect, test } from "bun:test";

test("enabled task guidance permits authorized owner agents without assigning arbitrary agents", () => {
  const instructions = appSection(["tasks"]);
  const skill = enabledStartupSkills(["tasks"]).find((entry) => entry.id === "substrate-tasks")!;
  for (const text of [instructions, skill.content]) {
    expect(text).not.toContain("Assign humans only");
    expect(text).toContain("your owner's agents when authorized");
    expect(text).toContain("actorId from list_agents");
  }
  expect(instructions).toContain('Use "owner" directly');
  expect(skill.content).toContain("assignable: false");
});
