import type { AgentCatalog, ListAgentsInput } from "@substrate/contracts/agents";
import type { CreateExternalAssistantValues } from "@substrate/contracts/external-assistants";

import type { CommittedPublisher } from "../../shared/committed";
import type { UserScope } from "../../shared/scope/types";
import type { ExternalAssistantOAuthService } from "../external-assistants/oauth-service";

/**
 * The owner's agents of both kinds. `apiURL` is the server's public base URL, where each external
 * agent's MCP URL starts; `oauthResources` registers an OAuth provider's assistant when it is
 * connected.
 */
export function createAgentService({
  publish,
  apiURL,
  oauthResources,
}: {
  publish: CommittedPublisher;
  apiURL: string;
  oauthResources?: Pick<ExternalAssistantOAuthService, "registerResource">;
}) {
  return {
    async listAgents(
      this: void,
      scope: UserScope,
      input: ListAgentsInput = {},
    ): Promise<AgentCatalog> {
      return {
        ...(await scope.owner.agents.list(input)),
        serverUrl: apiURL,
      };
    },
    async createExternalAgent(this: void, scope: UserScope, input: CreateExternalAssistantValues) {
      const created = await publish(await scope.owner.agents.createExternal(input));
      // Idempotent: an authorization request for the assistant registers it again if needed.
      if (created.kind === "external") await oauthResources?.registerResource(created);
      return created;
    },
  };
}
export type AgentService = ReturnType<typeof createAgentService>;
