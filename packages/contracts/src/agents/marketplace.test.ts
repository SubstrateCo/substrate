import { decodeAvatarCode } from "@substrate/agent-avatars/config";

import { marketplaceTemplate, marketplaceTemplateIds, marketplaceTemplates } from "./marketplace";
import { expect, test } from "bun:test";

test("the six first-party agents each have a distinct native shape and colour", () => {
  const looks = marketplaceTemplates.map((entry) => decodeAvatarCode(entry.avatar));
  expect(looks.every((look) => look !== null)).toBe(true);
  expect(new Set(looks.map((look) => look!.body)).size).toBe(6);
  expect(new Set(looks.map((look) => look!.color)).size).toBe(6);
  expect(looks[0]).toMatchObject({ body: "squircle", color: "ocean" });
});

test("launch packages contain six distinct jobs, 24 bounded skills and eight unscheduled drafts", () => {
  expect(marketplaceTemplates.map((entry) => entry.id)).toEqual([...marketplaceTemplateIds]);
  expect(marketplaceTemplates.flatMap((entry) => entry.skills)).toHaveLength(24);
  expect(marketplaceTemplates.flatMap((entry) => entry.routines)).toHaveLength(8);
  for (const entry of marketplaceTemplates) {
    expect(new Set(entry.skills.map((skill) => skill.id)).size).toBe(4);
    expect(entry.instructions).toContain("Follow the injected runtime policy");
    expect(entry.instructions).toContain("Other agents cannot approve");
    expect(entry.routines.every((draft) => draft.instructions.includes("No schedule exists"))).toBe(
      true,
    );
  }
  expect(marketplaceTemplate("email-inbox-manager")?.boundary).toContain("No live mailbox");
  expect(marketplaceTemplate("meeting-recap")?.boundary).toContain("Does not join or record");
  expect(marketplaceTemplates.filter((entry) => entry.exa).map((entry) => entry.id)).toEqual([
    "research-analyst",
  ]);
  expect(marketplaceTemplate("projects-manager")).toBeUndefined();
  expect(marketplaceTemplate("chief-bot", "99.0.0")).toBeUndefined();
});
