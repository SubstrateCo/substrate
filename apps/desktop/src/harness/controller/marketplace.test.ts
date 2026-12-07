import { harnessConfiguration } from "@substrate/contracts/agent-tools";
import { marketplaceTemplate, marketplaceTemplates } from "@substrate/contracts/agents/marketplace";
import { harnessInstructionsFiles, harnessKinds } from "@substrate/contracts/harness-runtime";
import { createHarnessHost } from "@substrate/harness-runtime";

import { catalogAgent, fixture } from "./test-support.ts";
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

const agent = () => ({
  ...catalogAgent,
  enabled: false,
  model: "gpt-native",
  marketplace: { templateId: "chief-bot" as const, version: "1.0.0", prepared: false },
});

async function setupFailure(f: ReturnType<typeof fixture>) {
  try {
    await f.controller.run("prepareMarketplace", { agentId: catalogAgent.id });
    return null;
  } catch (error) {
    return error;
  }
}

test("marketplace setup stages core assets before sending a receipt and never enables work", async () => {
  const f = fixture(undefined, [], { agents: [agent()] });
  try {
    await f.controller.run("synchronize");
    await f.controller.run("prepareMarketplace", { agentId: catalogAgent.id });
    expect([...f.marketplaceSkills.values()]).toEqual(marketplaceTemplate("chief-bot")!.skills);
    expect(f.requests().filter((entry) => entry === "prepare")).toHaveLength(1);
    expect(f.calls.some((call) => call.method === "execute")).toBe(false);
    expect(f.calls.some((call) => call.method === "resetDefaults")).toBe(true);
  } finally {
    f.controller.disconnect();
  }
});

test("partial asset failure sends no readiness receipt and retry preserves custom skill edits", async () => {
  const f = fixture(undefined, [], { agents: [agent()], failMarketplaceSkill: "decision-queue" });
  try {
    await f.controller.run("synchronize");
    expect(await setupFailure(f)).toBeInstanceOf(Error);
    expect(f.requests()).not.toContain("prepare");
    expect([...f.marketplaceSkills.keys()]).toEqual(["owner-brief"]);
  } finally {
    f.controller.disconnect();
  }
  const retry = fixture(undefined, [], { agents: [agent()] });
  try {
    const original = marketplaceTemplate("chief-bot")!.skills[0]!;
    retry.marketplaceSkills.set(original.id, { ...original, content: "My custom workflow" });
    await retry.controller.run("synchronize");
    await retry.controller.run("prepareMarketplace", { agentId: catalogAgent.id });
    expect(retry.marketplaceSkills.get(original.id)?.content).toBe("My custom workflow");
  } finally {
    retry.controller.disconnect();
  }
});

test("a remote desktop cannot install local content or send a receipt", async () => {
  const f = fixture(undefined, [], { agents: [agent()], homedElsewhere: [catalogAgent.id] });
  try {
    await f.controller.run("synchronize");
    expect(await setupFailure(f)).toBeInstanceOf(Error);
    expect(f.marketplaceSkills.size).toBe(0);
    expect(f.requests()).not.toContain("prepare");
  } finally {
    f.controller.disconnect();
  }
});

test("a package fingerprint mismatch leaves the agent paused without writing core files", async () => {
  const installed = agent();
  const f = fixture(undefined, [], {
    agents: [
      { ...installed, marketplace: { ...installed.marketplace, contentHash: "0".repeat(64) } },
    ],
  });
  try {
    await f.controller.run("synchronize");
    expect(await setupFailure(f)).toBeInstanceOf(Error);
    expect(f.marketplaceSkills.size).toBe(0);
    expect(f.requests()).not.toContain("prepare");
    expect(f.calls.some((call) => call.method === "resetDefaults")).toBe(false);
  } finally {
    f.controller.disconnect();
  }
});

test("optional Exa failure leaves core setup acknowledged; retry does not overwrite assets", async () => {
  const installed = {
    ...agent(),
    marketplace: { templateId: "research-analyst" as const, version: "1.0.0", prepared: true },
  };
  const f = fixture(undefined, [], { agents: [installed], failExa: true });
  try {
    await f.controller.run("synchronize");
    expect(await setupFailure(f)).toBeInstanceOf(Error);
    expect(f.marketplaceSkills.size).toBe(0);
    expect(f.calls.some((call) => call.method === "resetDefaults")).toBe(false);
    expect(f.exaInstalls).toEqual([`org-1/${catalogAgent.id}`]);
  } finally {
    f.controller.disconnect();
  }
});

test("all six packages materialize real role and skill files for every supported harness while paused", async () => {
  const root = await mkdtemp("/private/tmp/opencode/marketplace-files-");
  const host = await createHarnessHost({ accountDirectory: root });
  const definitions = marketplaceTemplates.flatMap((template) =>
    harnessKinds.map((harness) => ({
      ...agent(),
      id: `${template.id}-${harness}`,
      harness,
      instructions: template.instructions,
      name: template.name,
    })),
  );
  try {
    await host.configure(harnessConfiguration({ organizationId: "org-1", agents: definitions }));
    for (const template of marketplaceTemplates)
      for (const harness of harnessKinds) {
        const scope = { organizationId: "org-1", agentId: `${template.id}-${harness}`, harness };
        await host.resetDefaults(scope);
        for (const skill of template.skills) await host.saveSkill({ ...scope, skill });
        const scanned = await host.scanConfiguration(scope);
        for (const skill of template.skills)
          expect(scanned.skills.find((entry) => entry.id === skill.id)?.content).toBe(
            skill.content,
          );
        const instructions = await readFile(
          join(root, "orgs", "org-1", scope.agentId, harnessInstructionsFiles[harness]),
          "utf8",
        );
        expect(instructions).toContain(template.instructions);
      }
  } finally {
    await host.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
