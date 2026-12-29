import {
  agentToolProvider,
  harnessConfiguration,
  managedPrefix,
} from "@substrate/contracts/agent-tools";
import { appIds } from "@substrate/contracts/apps";

import { z } from "zod";

/**
 * Measures the size of the text every agent session carries: policy, instructions, tool
 * descriptions and schemas, and skills. Tokens are estimated as characters / 4.
 */
export function contextSize() {
  const organizationId = "00000000-0000-4000-8000-000000000001";
  const agent = {
    id: "00000000-0000-4000-8000-000000000002",
    name: "Scout",
    instructions: "",
    harness: "claude" as const,
    model: "opus",
    enabled: true,
    disabledApps: [],
    substrateGuide: true,
  };
  const configured = harnessConfiguration({ organizationId, agents: [agent], enabledApps: appIds })
    .agents[0]!;
  const provider = agentToolProvider();
  const schema = (value: z.ZodType | undefined, io: NonNullable<z.core.ToJSONSchemaParams["io"]>) =>
    value ? JSON.stringify(z.toJSONSchema(value, { io, unrepresentable: "any" })).length : 0;

  const tools = (configured.tools?.main ?? []).flatMap((name) => {
    const tool = provider.describe(name);
    if (!tool) return [];
    return [
      {
        name,
        description: tool.description.length,
        input: schema(tool.input, "input"),
        output: schema(tool.output, "output"),
      },
    ];
  });
  const skills = configured.managedSkills.filter((skill) => skill.installed);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const rows: [string, number][] = [
    [
      "Runtime policy (managed prefix)",
      managedPrefix({
        agentName: agent.name,
        agentId: agent.id,
        organizationId,
        enabledApps: appIds,
      }).length,
    ],
    ["Startup instructions", configured.instructions.length],
    ["MCP server instructions", provider.server.instructions.length],
    ["Skill descriptions", sum(skills.map((skill) => skill.description.length))],
    [`Tool descriptions (${tools.length} tools)`, sum(tools.map((tool) => tool.description))],
    ["Tool input schemas", sum(tools.map((tool) => tool.input))],
    ["Tool output schemas", sum(tools.map((tool) => tool.output))],
    ["Skill contents (loaded on demand)", sum(skills.map((skill) => skill.content.length))],
  ];
  const always = sum(rows.slice(0, 4).map((row) => row[1]));
  return {
    estimate: "characters / 4; not model-tokenizer counts",
    limitations: [
      "Installed skill contents are loaded on demand, not all at startup.",
      "Tool schema inclusion depends on the harness; output schemas are not necessarily model context.",
      "Excludes native harness prompts, conversation history, tool results, and runtime memory.",
    ],
    parts: rows.map(([name, characters]) => ({
      name,
      characters,
      estimatedTokens: Math.round(characters / 4),
    })),
    always: { characters: always, estimatedTokens: Math.round(always / 4) },
    tools: tools.toSorted((a, b) => b.description + b.input - a.description - a.input),
    skills: skills.map((skill) => ({
      id: skill.id,
      description: skill.description.length,
      content: skill.content.length,
    })),
  };
}
