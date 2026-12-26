import { appIds, type AppId } from "../apps/index.ts";
import { harnessConfiguration, type RuntimeAgentDefinition } from "./configuration.ts";
import { retiredStartupSkillIds, startupSkills } from "./skills/registry.ts";
import { expect, test } from "bun:test";

const definition: RuntimeAgentDefinition = {
  id: "agent-a",
  name: "Agent",
  instructions: "Work locally",
  harness: "codex",
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
};

test("native labels use the agent's workspace name without changing its identity", () => {
  const [agent] = harnessConfiguration({
    organizationId: "org-a",
    organizationName: "Acme",
    agents: [{ ...definition, name: "Research Assistant" }],
  }).agents;
  expect(agent).toMatchObject({
    id: "agent-a",
    directoryName: "Acme--Research Assistant",
    sessionTitle: "Acme · Research Assistant",
  });
});

function runtimeAgent(
  overrides: Partial<RuntimeAgentDefinition> = {},
  enabledApps: AppId[] = ["tasks"],
) {
  return harnessConfiguration({
    organizationId: "org-a",
    agents: [{ ...definition, ...overrides }],
    enabledApps,
  }).agents[0]!;
}

test("the guide keeps skills local and leaves folder selection to the harness", () => {
  const { instructions } = runtimeAgent();
  expect(instructions).toContain("Create skills locally in your Substrate agent folder.");
  expect(instructions).toContain("Never install skills globally.");
  expect(instructions).not.toContain("/skills/");
});

test("the guide prepends Substrate's instructions, and enabled apps install their skills", () => {
  const agent = runtimeAgent();
  expect(agent.instructions.startsWith("# Substrate workspace")).toBe(true);
  expect(agent.instructions).toContain("Organization ID: org-a");
  expect(agent.instructions).toContain("Call directly exposed tools as offered");
  expect(agent.instructions).toContain(
    'execute {name: "search", input: { query, type?, match? } }',
  );
  expect(agent.instructions).toContain("Input reminders for core operations (not full schemas)");
  expect(agent.instructions.endsWith("## Agent instructions\n\nWork locally")).toBe(true);
  const installed = agent.managedSkills.filter((skill) => skill.installed).map((skill) => skill.id);
  expect(installed).toContain("substrate-tasks");
  expect(installed).not.toContain("substrate-inbox");
  expect(agent.managedSkills.map((skill) => skill.id)).toEqual([
    ...startupSkills.map((skill) => skill.id),
    ...retiredStartupSkillIds,
  ]);
  expect(agent.managedSkills.find((skill) => skill.id === "substrate-inbox")).toMatchObject({
    installed: false,
  });
});

test("main folders can publish and keeper folders only update memory", () => {
  const { tools } = runtimeAgent();
  expect(tools?.main).toContain("reply");
  expect(tools?.main).toContain("save_handoff");
  expect(tools?.main).toContain("gateway_list");
  expect(tools?.main).toContain("gateway_describe");
  expect(tools?.main).toContain("gateway_call");
  expect(tools?.keeper).toEqual(["update_memory"]);
});

test("all apps fit in 7,500 startup characters with routing and write reminders", () => {
  const { instructions } = runtimeAgent({ instructions: "" }, [...appIds]);
  expect(instructions).toContain("sourceMessageId");
  expect(instructions).toContain("read_conversation");
  expect(instructions.length).toBeLessThanOrEqual(7500);
});

test("without the guide the agent runs on its own instructions and keeps its tools", () => {
  const agent = runtimeAgent({ substrateGuide: false });
  expect(agent.instructions).toBe("Work locally");
  expect(agent.tools?.main).toContain("reply");
  expect(agent.tools?.main).toContain("create_tasks");
});

test("a disabled app removes its skill and tools, and the core tools stay", () => {
  const agent = runtimeAgent({ disabledApps: ["tasks"] }, ["tasks"]);
  const installed = agent.managedSkills.filter((skill) => skill.installed).map((skill) => skill.id);
  expect(installed).not.toContain("substrate-tasks");
  expect(installed).toContain("substrate-contacts");
  expect(agent.tools?.main).not.toContain("create_tasks");
  expect(agent.tools?.main).toContain("create_contacts");
  for (const core of ["reply", "save_handoff", "get_me", "search", "delete_records"])
    expect(agent.tools?.main).toContain(core);
});

test("an agent can disable Tables without losing Tasks", () => {
  const agent = runtimeAgent({ disabledApps: ["tables"] }, ["tasks", "tables"]);
  expect(agent.tools?.main).not.toContain("query_custom_rows");
  expect(agent.tools?.main).toContain("create_tasks");
  expect(
    agent.managedSkills.filter((skill) => skill.installed).map((skill) => skill.id),
  ).not.toContain("substrate-custom-tables");
});

test("disabling an app the organization has not enabled changes nothing", () => {
  const disabled = runtimeAgent({ disabledApps: ["tasks"] }, []);
  expect(disabled).toEqual(runtimeAgent({}, []));
});
