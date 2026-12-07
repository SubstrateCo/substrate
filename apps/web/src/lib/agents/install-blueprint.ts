import {
  marketplaceExaUrl,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";

import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Writes a blueprint's files for an agent on its home desktop: the agent folder, the included
 * skills, and the keyless Exa connection when the blueprint has one. Safe to run again after a
 * failure: a skill that is already on disk is kept, so an edit is not replaced.
 */
export async function setUpBlueprint(
  template: MarketplaceTemplate,
  agentId: string,
  local: LocalConfigurationController,
  mcp: Pick<McpConnectionsController, "list" | "save" | "setAgent">,
  pause = wait,
) {
  // The desktop learns of a new agent from a realtime event, which can arrive after this call.
  for (let attempt = 0; ; attempt++) {
    try {
      await local.resetDefaults();
      break;
    } catch (error) {
      if (attempt === 4) throw error;
      await pause(500);
    }
  }
  const { skills } = await local.scan();
  for (const skill of template.skills) {
    if (skills.some((entry) => entry.id === skill.id)) continue;
    await local.saveSkill({
      name: skill.name,
      description: skill.description,
      content: skill.content,
    });
  }
  if (!template.exa) return;
  const existing = (await mcp.list()).find(
    ({ connection }) =>
      connection.transport === "http" &&
      connection.url === marketplaceExaUrl &&
      connection.auth.type === "none",
  );
  if (!existing)
    await mcp.save({
      connection: { name: "Exa", transport: "http", url: marketplaceExaUrl },
      agentId,
    });
  else if (!existing.agentIds.includes(agentId))
    await mcp.setAgent({ agentId, connectionId: existing.connection.id, enabled: true });
}
