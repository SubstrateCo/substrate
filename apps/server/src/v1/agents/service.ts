import type {
  saveAgentTriggersInput,
  saveAgentInput,
  deleteAgentInput,
  setAgentAvatarInput,
  AgentCatalog,
  ListAgentsInput,
  UpdateAgentValues,
} from "@substrate/contracts/agents";
import type { CreateExternalAssistantValues } from "@substrate/contracts/external-assistants";

import type { CommittedPublisher } from "../../shared/committed";
import type { UserScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ExternalAssistantOAuthService } from "../external-assistants/oauth-service";
import type { z } from "zod";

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
    listAgents(this: void, scope: UserScope, input: ListAgentsInput = {}) {
      return serviceResult(async (): Promise<AgentCatalog> => ({
        ...(await scope.owner.agents.list(input)),
        serverUrl: apiURL,
      }));
    },
    updateAgent(this: void, scope: UserScope, input: UpdateAgentValues) {
      return serviceResult(async () => publish(await scope.owner.agents.updateAgent(input)));
    },
    createExternalAgent(this: void, scope: UserScope, input: CreateExternalAssistantValues) {
      return serviceResult(async () => {
        const created = await publish(await scope.owner.agents.createExternal(input));
        // Idempotent: an authorization request for the assistant registers it again if needed.
        if (created.kind === "external") await oauthResources?.registerResource(created);
        return created;
      });
    },
    saveAgent(this: void, scope: UserScope, input: z.output<typeof saveAgentInput>) {
      return serviceResult(async () => publish(await scope.owner.agents.saveAgent(input)));
    },
    setAgentAvatar(this: void, scope: UserScope, input: z.output<typeof setAgentAvatarInput>) {
      return serviceResult(async () =>
        publish(await scope.owner.agents.setAvatar(input.id, input.avatar)),
      );
    },
    deleteAgent(this: void, scope: UserScope, input: z.output<typeof deleteAgentInput>) {
      return serviceResult(async () => publish(await scope.owner.agents.deleteAgent(input.id)));
    },
    saveAgentTriggers(
      this: void,
      scope: UserScope,
      input: z.output<typeof saveAgentTriggersInput>,
    ) {
      return serviceResult(async () => publish(await scope.owner.agents.saveTriggers(input)));
    },
    setAgentHomeDevice(this: void, scope: UserScope, input: z.output<typeof deleteAgentInput>) {
      return serviceResult(async () => publish(await scope.owner.agents.setHomeDevice(input.id)));
    },
  };
}
export type AgentService = ReturnType<typeof createAgentService>;
