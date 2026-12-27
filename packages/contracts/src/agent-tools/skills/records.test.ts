import { mcpTools } from "../tools/index.ts";
import { recordsSkill } from "./records.ts";
import { enabledStartupSkills } from "./registry.ts";
import { expect, test } from "bun:test";

test("every agent gets the records skill, also with no app enabled", () => {
  expect(enabledStartupSkills([])).toContain(recordsSkill);
});

test("the records skill refers only to registered tools", () => {
  const references = [...recordsSkill.content.matchAll(/`([a-z]+_[a-z_]+)`/g)].map(
    (match) => match[1]!,
  );
  expect(references).toContain("update_record_links");
  for (const name of references) expect(name in mcpTools).toBe(true);
});
