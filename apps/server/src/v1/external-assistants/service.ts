import type {
  CreateExternalAssistantValues,
  ExternalAssistantCatalog,
  UpdateExternalAssistantValues,
} from "@substrate/contracts/external-assistants";
import type { ExternalAssistantRepositories } from "@substrate/database/external-assistants";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ExternalKeyIssuer } from "./keys";
import type { ExternalAssistantOAuthService } from "./oauth-service";

/**
 * The signed-in owner's external assistants in the active workspace. Another person's assistant
 * fails the same way as a missing one.
 */
export function createExternalAssistantService({
  publish,
  assistants,
  issueKey,
  apiURL,
  oauthResources,
}: {
  publish: CommittedPublisher;
  assistants: ExternalAssistantRepositories;
  issueKey: ExternalKeyIssuer;
  /** The server's public base URL, where each assistant's MCP URL starts. */
  apiURL: string;
  /** Registers an OAuth provider's assistant as a resource when it is created. */
  oauthResources?: Pick<ExternalAssistantOAuthService, "registerResource">;
}) {
  const own = (scope: WorkspaceScope) => assistants(scope.userId, scope.organizationId);
  return {
    list(this: void, scope: WorkspaceScope) {
      return serviceResult(async (): Promise<ExternalAssistantCatalog> => ({
        assistants: await own(scope).list(),
        serverUrl: apiURL,
      }));
    },
    create(this: void, scope: WorkspaceScope, input: CreateExternalAssistantValues) {
      return serviceResult(async () => {
        const created = await publish(await own(scope).create(input));
        // Idempotent: an authorization request for the assistant registers it again if needed.
        await oauthResources?.registerResource(created);
        return created;
      });
    },
    update(this: void, scope: WorkspaceScope, input: UpdateExternalAssistantValues) {
      return serviceResult(async () => publish(await own(scope).update(input)));
    },
    remove(this: void, scope: WorkspaceScope, id: string) {
      return serviceResult(async () => publish(await own(scope).remove(id)));
    },
    /**
     * Replaces the assistant's key. The plugin creates the new key, which counts only once the
     * assistant names it; the bind ends the old key in the same commit (see `bindKey`). A key that
     * could not be bound is deleted. The whole key is in this result only. Never log or cache it.
     */
    issueKey(this: void, scope: WorkspaceScope, id: string) {
      return serviceResult(async () => {
        const assistant = own(scope);
        await assistant.requireKeyable(id);
        const created = await issueKey({ userId: scope.userId, assistantId: id });
        try {
          return await publish(await assistant.bindKey(id, created));
        } catch (error) {
          await assistant.discardKey(created.id);
          throw error;
        }
      });
    },
  };
}
export type ExternalAssistantService = ReturnType<typeof createExternalAssistantService>;
