import type {
  CreateExternalAssistantValues,
  ExternalAssistantCatalog,
  UpdateExternalAssistantValues,
} from "@substrate/contracts/external-assistants";
import type { ExternalAssistantRepositories } from "@substrate/database/external-assistants";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

/**
 * The signed-in owner's external assistants in the active workspace. Another person's assistant
 * fails the same way as a missing one.
 */
export function createExternalAssistantService({
  publish,
  assistants,
  apiURL,
}: {
  publish: CommittedPublisher;
  assistants: ExternalAssistantRepositories;
  /** The server's public base URL, where each assistant's MCP URL starts. */
  apiURL: string;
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
      return serviceResult(async () => publish(await own(scope).create(input)));
    },
    update(this: void, scope: WorkspaceScope, input: UpdateExternalAssistantValues) {
      return serviceResult(async () => publish(await own(scope).update(input)));
    },
    remove(this: void, scope: WorkspaceScope, id: string) {
      return serviceResult(async () => publish(await own(scope).remove(id)));
    },
    /** The whole key is in this result only. Never log or cache it. */
    issueKey(this: void, scope: WorkspaceScope, id: string) {
      return serviceResult(async () => publish(await own(scope).issueKey(id)));
    },
  };
}
export type ExternalAssistantService = ReturnType<typeof createExternalAssistantService>;
