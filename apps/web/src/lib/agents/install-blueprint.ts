import {
  marketplaceConnectionMatches,
  marketplaceSkill,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";

import {
  desktopBlueprintCandidate,
  managedBlueprintCandidate,
  type BlueprintManagedConnectionsPort,
} from "./blueprint-connections";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";

export type BlueprintRequirementSelection =
  | { kind: "skip" }
  | { kind: "managed"; connectionId: string }
  | { kind: "desktop"; connectionId: string }
  | { kind: "local" };

export interface BlueprintInstallOptions {
  selections: Record<string, BlueprintRequirementSelection>;
  managed?: BlueprintManagedConnectionsPort;
}

export type BlueprintLocalConfiguration = Pick<
  LocalConfigurationController,
  "resetDefaults" | "scan"
> & {
  installSkill(input: { source: string; name: string }): Promise<void>;
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Writes a blueprint's files for an agent on its home desktop: the agent folder, the included
 * skills, and the owner's explicitly selected connections. Safe to run again after a
 * failure: a skill that is already on disk is kept, so an edit is not replaced.
 * Package installs retain their source and lock for the existing update flow.
 */
export async function setUpBlueprint(
  template: MarketplaceTemplate,
  agentId: string,
  local: BlueprintLocalConfiguration,
  mcp: Pick<McpConnectionsController, "list" | "save" | "setAgent" | "test">,
  options?: BlueprintInstallOptions,
  pause = wait,
) {
  const includedSkills = template.skills.map(marketplaceSkill);
  // Reject missing/invalid choices before writing files. Revalidate against live state below.
  for (const requirement of template.requirements) {
    const selection = options?.selections[requirement.id];
    if (!selection) throw new Error(`Choose a connection or skip ${requirement.name}.`);
    if (selection.kind === "skip" && !requirement.optional)
      throw new Error(`${requirement.name} is required.`);
    if (selection.kind === "local" && !requirement.localOption)
      throw new Error(`${requirement.name} has no local setup option.`);
  }
  const assignments: (() => Promise<void>)[] = [];
  for (const requirement of template.requirements) {
    const selection = options!.selections[requirement.id]!;
    if (selection.kind === "skip") continue;
    if (selection.kind === "managed") {
      const managed = options?.managed;
      if (!managed) throw new Error("Managed connections are unavailable.");
      const connection = (await managed.list()).find(
        (entry) => entry.id === selection.connectionId,
      );
      if (
        !connection ||
        !marketplaceConnectionMatches(requirement, managedBlueprintCandidate(connection))
      )
        throw new Error(
          `Review the selected connection for ${requirement.name}; its access or approved tools changed.`,
        );
      assignments.push(() => managed.assign(connection.id, agentId));
      continue;
    }
    let view;
    if (selection.kind === "local") {
      const option = requirement.localOption!;
      // An explicit local setup may reuse only the identical keyless endpoint.
      view = (await mcp.list()).find(
        ({ connection }) =>
          connection.transport === "http" &&
          connection.url === option.endpoint &&
          connection.auth.type === "none" &&
          connection.secretHeaders.length === 0 &&
          Object.keys(connection.headers).length === 0,
      );
      if (!view) {
        const saved = await mcp.save({
          connection: { name: option.name, transport: "http", url: option.endpoint },
        });
        if (!("id" in saved))
          throw new Error(
            `The local setup for ${requirement.name} now requires credentials. Review the connection.`,
          );
        view = (await mcp.list()).find(({ connection }) => connection.id === saved.id);
      }
    } else {
      view = (await mcp.list()).find(({ connection }) => connection.id === selection.connectionId);
    }
    if (
      !view ||
      !marketplaceConnectionMatches(requirement, await desktopBlueprintCandidate(view, mcp))
    )
      throw new Error(
        `Review the selected desktop connection for ${requirement.name}; sign-in or required tools are unavailable.`,
      );
    const connectionId = view.connection.id;
    if (!view.agentIds.includes(agentId))
      assignments.push(() => mcp.setAgent({ agentId, connectionId, enabled: true }));
  }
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
  const missing = new Set(includedSkills.map((skill) => skill.name));
  for (const entry of skills) {
    missing.delete(entry.id);
    if (!missing.size) break;
  }
  for (const skill of includedSkills) {
    if (!missing.has(skill.name)) continue;
    await local.installSkill(skill);
  }
  for (const assign of assignments) await assign();
}
