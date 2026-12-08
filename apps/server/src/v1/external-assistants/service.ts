import type { ExternalAssistantRepositories } from "@substrate/database/external-assistants";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ExternalKeyIssuer } from "./keys";

/**
 * The connection actions on the signed-in owner's external assistants in the active workspace; the
 * agents' service lists, creates, changes and removes them. Another person's assistant fails the
 * same way as a missing one.
 */
export function createExternalAssistantService({
  publish,
  assistants,
  issueKey,
}: {
  publish: CommittedPublisher;
  assistants: ExternalAssistantRepositories;
  issueKey: ExternalKeyIssuer;
}) {
  const own = (scope: WorkspaceScope) => assistants(scope.userId, scope.organizationId);
  return {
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
