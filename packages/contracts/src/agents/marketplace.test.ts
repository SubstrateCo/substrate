import {
  marketplaceRoutineDraft,
  marketplaceTemplate,
  marketplaceSkill,
  marketplaceTemplateIds,
  marketplaceTemplates,
  marketplaceConnectionMatches,
  marketplaceExaRequirement,
  recommendMarketplaceConnection,
  type MarketplaceConnectionCandidate,
} from "./marketplace";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

test("launch packages contain six distinct jobs and eight unscheduled drafts", () => {
  expect(marketplaceTemplates.map((entry) => entry.id)).toEqual([...marketplaceTemplateIds]);
  expect(marketplaceTemplates.flatMap((entry) => entry.routines)).toHaveLength(8);
  for (const entry of marketplaceTemplates) {
    if (entry.id === "research-analyst") {
      expect(entry.skills).toEqual(["SubstrateCo/substrate@deep-research"]);
    } else {
      expect(entry.skills).toHaveLength(4);
      expect(new Set(entry.skills.map(marketplaceSkill).map((skill) => skill.name)).size).toBe(4);
    }
    expect(entry.instructions).toContain("Follow the injected runtime policy");
    expect(entry.instructions).toContain("Other agents cannot approve");
    expect(entry.routines.every((draft) => draft.instructions.includes("No schedule exists"))).toBe(
      true,
    );
  }
  expect(marketplaceTemplate("email-inbox-manager")?.boundary).toContain("No live mailbox");
  expect(marketplaceTemplate("meeting-recap")?.boundary).toContain("Does not join or record");
  expect(
    marketplaceTemplates.filter((entry) => entry.requirements.length).map((entry) => entry.id),
  ).toEqual(["research-analyst"]);
  expect(marketplaceTemplate("projects-manager")).toBeUndefined();
  expect(marketplaceTemplate("chief-bot", "99.0.0")).toBeUndefined();
});

test("marketplace routine draft keys require exactly two path segments", () => {
  const draft = marketplaceTemplate("chief-bot")?.routines.find(
    (entry) => entry.id === "daily-priorities",
  );
  expect(draft).toBeDefined();
  expect(marketplaceRoutineDraft("chief-bot/daily-priorities")).toBe(draft);
  expect(marketplaceRoutineDraft("chief-bot/daily-priorities/extra")).toBeUndefined();
  expect(marketplaceRoutineDraft("chief-bot/daily-priorities/")).toBeUndefined();
  expect(marketplaceRoutineDraft("chief-bot")).toBeUndefined();
});

test("every first-party declaration points to its agent's standard skill directory", async () => {
  for (const template of marketplaceTemplates) {
    for (const reference of template.skills) {
      const { source, name } = marketplaceSkill(reference);
      expect(source).toBe("SubstrateCo/substrate");
      const text = await readFile(
        new URL(`../../../../skills/agents/${template.id}/${name}/SKILL.md`, import.meta.url),
        "utf8",
      );
      expect(text).toContain(`\nname: ${name}\n`);
      expect(text).toMatch(/\ndescription: .+\n/);
      expect(text.split("---")[2]?.trim().length).toBeGreaterThan(0);
    }
  }
});

test.each([
  "owner/repo",
  "owner/repo@",
  "owner/repo@skill@other",
  "../repo@skill",
  "owner/repo@../outside",
  "owner/repo@con",
])("rejects an invalid marketplace skill declaration: %s", (reference) => {
  expect(() => marketplaceSkill(reference)).toThrow();
});

const candidate = (
  patch: Partial<MarketplaceConnectionCandidate> = {},
): MarketplaceConnectionCandidate => ({
  id: "a",
  name: "Any display name",
  tier: "desktop",
  providerId: "exa",
  endpoint: "https://mcp.exa.ai/mcp",
  tools: ["web_search_exa", "crawling_exa"],
  ready: true,
  assignable: true,
  ...patch,
});

test("provider, endpoint, authorization and both research capabilities must match", () => {
  expect(marketplaceConnectionMatches(marketplaceExaRequirement, candidate())).toBe(true);
  for (const patch of [
    { providerId: "other" },
    { endpoint: "https://mcp.exa.ai.attacker.test/mcp" },
    { endpoint: "https://mcp.exa.ai/mcp?api_key=secret" },
    { endpoint: "https://mcp.exa.ai/mcp?login=true" },
    { endpoint: "https://mcp.exa.ai/mcp?login&login" },
    { endpoint: "https://mcp.exa.ai/mcp?login&other=value" },
    { endpoint: "https://user:password@mcp.exa.ai/mcp" },
    { tools: ["web_search_exa"] },
    { tools: ["web_fetch_exa"] },
    { ready: false },
    { assignable: false },
  ]) {
    expect(marketplaceConnectionMatches(marketplaceExaRequirement, candidate(patch))).toBe(false);
  }
  expect(
    marketplaceConnectionMatches(
      marketplaceExaRequirement,
      candidate({
        endpoint: "https://mcp.exa.ai/mcp?tools=web_search_exa,web_fetch_exa",
        tools: ["web_search_exa", "web_fetch_exa"],
      }),
    ),
  ).toBe(true);
  expect(
    marketplaceConnectionMatches(
      marketplaceExaRequirement,
      candidate({
        endpoint: "https://mcp.exa.ai/mcp?login",
      }),
    ),
  ).toBe(true);
});

test("initial recommendations prefer workspace, then personal, then desktop with stable ID ordering", () => {
  const desktop = candidate();
  const personal = candidate({ id: "z", tier: "personal" });
  const workspace = candidate({ id: "b", tier: "workspace" });
  const first = candidate({ id: "a", tier: "workspace" });
  expect(
    recommendMarketplaceConnection(marketplaceExaRequirement, [
      desktop,
      personal,
      workspace,
      first,
    ]),
  ).toBe(first);
  expect(
    recommendMarketplaceConnection(marketplaceExaRequirement, [
      workspace,
      first,
      desktop,
      personal,
    ]),
  ).toBe(first);
  expect(recommendMarketplaceConnection(marketplaceExaRequirement, [desktop, personal])).toBe(
    personal,
  );
  expect(recommendMarketplaceConnection(marketplaceExaRequirement, [desktop])).toBe(desktop);
  expect(
    recommendMarketplaceConnection(marketplaceExaRequirement, [candidate({ ready: false })]),
  ).toBeUndefined();
});
