import { mcpTools } from "../tools/index.ts";
import { recordsSkill } from "./records.ts";
import { appGuides, enabledStartupSkills } from "./registry.ts";
import { expect, test } from "bun:test";

test("every agent gets the records skill, also with no app enabled", () => {
  expect(enabledStartupSkills([])).toContain(recordsSkill);
});

test("the records skill refers only to registered tools", () => {
  const references = [...recordsSkill.content.matchAll(/`([a-z]+_[a-z_]+)`/g)].map(
    (match) => match[1]!,
  );
  expect(references).toContain("attach_message");
  for (const name of references) expect(name in mcpTools).toBe(true);
});

test("background guidance asks for a plain reply without ask", () => {
  const background = recordsSkill.content.split("## Background turns")[1]!;
  expect(background).toContain("plain reply");
  expect(background).toContain("without ask");
});

test("app skills leave the shared record rules to the records skill", () => {
  const shared = [
    "Your owner's request in this turn is the approval",
    "Reuse it only to retry",
    "A link never gives anyone access",
  ];
  for (const guide of appGuides)
    for (const rule of shared)
      expect({ skill: guide.skill.id, rule, found: guide.skill.content.includes(rule) }).toEqual({
        skill: guide.skill.id,
        rule,
        found: false,
      });
});
