import { catalogSkillSchema } from "../agents/skill-catalog.ts";
import { rendererLocalSchemas } from "../harness/ipc.ts";
import { packageSkillNameSchema, skillSourcePreviewSchema } from "./skill-packages.ts";
import { expect, test } from "bun:test";

const reserved = [
  "con",
  "prn",
  "aux",
  "nul",
  ...Array.from({ length: 10 }, (_, digit) => `com${digit}`),
  ...Array.from({ length: 10 }, (_, digit) => `lpt${digit}`),
];
const nearMisses = ["console", "com10", "nul-skill", "aux1", "lpt", "prn-tools", "my-con"];

/** Every place a skill package name enters Substrate: owner input, previews and the catalog. */
const accepts = (name: string) => [
  packageSkillNameSchema.safeParse(name).success,
  rendererLocalSchemas.installSkillPackage.safeParse({
    harness: "claude",
    agentId: "agent",
    source: "owner/repo",
    name,
  }).success,
  rendererLocalSchemas.removeSkillPackage.safeParse({ harness: "claude", agentId: "agent", name })
    .success,
  skillSourcePreviewSchema.safeParse({
    source: "owner/repo",
    skills: [{ name, description: "" }],
  }).success,
  catalogSkillSchema.safeParse({ name, source: "owner/repo", installs: 0 }).success,
];

test.each(reserved)("skill package names reject the Windows device name %s", (name) => {
  expect(accepts(name)).toEqual([false, false, false, false, false]);
});

test.each(nearMisses)("skill package names still accept %s", (name) => {
  expect(accepts(name)).toEqual([true, true, true, true, true]);
});
