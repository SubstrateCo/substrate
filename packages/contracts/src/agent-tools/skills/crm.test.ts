import { mcpTools } from "../tools/index.ts";
import { crmSkill } from "./crm.ts";
import { startupSkills } from "./registry.ts";
import { expect, test } from "bun:test";

test("the built-in CRM workflow ships once and refers only to registered tools", () => {
  expect(startupSkills.filter((skill) => skill.id === "substrate-crm")).toEqual([crmSkill]);
  const references = [...crmSkill.content.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((match) => match[1]);
  expect(references).toContain("update_crm_deal");
  expect(references).toContain("list_interactions");
  for (const name of references) expect(name! in mcpTools).toBe(true);
});
