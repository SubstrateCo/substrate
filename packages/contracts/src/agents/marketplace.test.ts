import { decodeAvatarCode } from "@substrate/agent-avatars/config";

import {
  installMarketplaceAgentInput,
  marketplaceContentHash,
  marketplaceTemplate,
  marketplaceTemplateIds,
  marketplaceTemplates,
} from "./marketplace";
import { expect, test } from "bun:test";

test("the six first-party agents each have a distinct native shape and colour", () => {
  const looks = marketplaceTemplates.map((entry) => decodeAvatarCode(entry.avatar));
  expect(looks.every((look) => look !== null)).toBe(true);
  expect(new Set(looks.map((look) => look!.body)).size).toBe(6);
  expect(new Set(looks.map((look) => look!.color)).size).toBe(6);
  expect(looks[0]).toMatchObject({ body: "squircle", color: "ocean" });
});

test("package fingerprints bind role, skills, routines and connection declarations", async () => {
  const content = marketplaceTemplates[0]!;
  const original = await marketplaceContentHash(content);
  expect(original).toMatch(/^[a-f0-9]{64}$/);
  expect(await marketplaceContentHash(structuredClone(content))).toBe(original);
  for (const changed of [
    { ...content, instructions: `${content.instructions}\nChanged` },
    { ...content, skills: content.skills.slice(1) },
    { ...content, routines: [] },
    { ...content, exa: true },
  ])
    expect(await marketplaceContentHash(changed)).not.toBe(original);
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

test("installation rejects unavailable packages, blank/long names and invented versions", () => {
  const input = {
    organizationId: "workspace",
    requestId: crypto.randomUUID(),
    templateId: "chief-bot",
    version: "1.0.0",
    name: "  My chief  ",
    harness: "opencode",
    model: "provider/model",
  };
  expect(installMarketplaceAgentInput.parse(input).name).toBe("My chief");
  for (const change of [
    { name: "   " },
    { name: "a".repeat(81) },
    { templateId: "community-code" },
    { version: "2.0.0" },
    { model: "" },
    { enabled: true },
    { instructions: "untrusted" },
  ])
    expect(installMarketplaceAgentInput.safeParse({ ...input, ...change }).success).toBe(false);
});
