import {
  externalServerTools,
  mcpTools,
  toolCallPolicy,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import type { AppId } from "@substrate/contracts/apps";
import { externalApprovalDescription } from "@substrate/contracts/external-assistants";
import { externalSkillNames } from "@substrate/contracts/external-assistants/guidance";
import { externalToolsFor } from "@substrate/contracts/external-assistants/tools";

export interface ExternalToolCatalog {
  /**
   * The tools an assistant calls by name: get_overview, the inbox and subscription tools,
   * get_skill. A direct tool shadows the server tool of the same name, which `server` never holds.
   */
  direct: ReadonlyMap<string, ToolDefinition>;
  /** The server tools an assistant reaches through search and execute. */
  server: ReadonlyMap<string, ToolDefinition>;
}

const catalogs = new Map<string, ExternalToolCatalog>();

/**
 * The tools of an assistant with these enabled apps. The result is shared by every call with the
 * same apps, so callers may key their own caches on it.
 */
export function externalToolCatalog(enabledApps: readonly AppId[]): ExternalToolCatalog {
  const key = [...enabledApps].sort().join(",");
  let catalog = catalogs.get(key);
  if (!catalog) {
    const direct: Record<string, ToolDefinition> = externalToolsFor(
      externalSkillNames(enabledApps),
    );
    catalog = {
      direct: new Map(Object.entries(direct)),
      server: new Map(
        externalServerTools(enabledApps).map((name) => {
          const definition: ToolDefinition = mcpTools[name];
          // A call that waits for the owner says what the assistant gets back.
          if (toolCallPolicy(name, "external") === "approval")
            return [
              name,
              { ...definition, description: externalApprovalDescription(definition.description) },
            ] as const;
          return [name, definition] as const;
        }),
      ),
    };
    catalogs.set(key, catalog);
  }
  return catalog;
}
