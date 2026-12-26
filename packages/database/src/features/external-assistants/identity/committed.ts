import { commit, commitWrites } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createExternalAssistantRepository } from "./repository";

/**
 * The connection actions on the owner's assistants in one workspace; the agents' repository lists,
 * updates and removes them. Each write commits and returns its hints.
 */
export function externalAssistantRepositories(db: DatabaseExecutor) {
  return (userId: string, organizationId: string) => {
    const open = (executor: DatabaseExecutor) =>
      createExternalAssistantRepository(executor, userId, organizationId);
    return commitWrites(open(db), ["requireKeyable", "discardKey"], (work) =>
      commit(db, (tx) => work(open(tx))),
    );
  };
}

export type ExternalAssistantRepositories = ReturnType<typeof externalAssistantRepositories>;
