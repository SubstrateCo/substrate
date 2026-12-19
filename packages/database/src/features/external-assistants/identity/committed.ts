import type { CreateExternalAssistantValues } from "@substrate/contracts/external-assistants";

import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createExternalAssistantRepository, type CreatedExternalKey } from "./repository";

/**
 * The connection actions on the owner's assistants in one workspace; the agents' repository lists,
 * updates and removes them. Each write commits and returns its hints.
 */
export function externalAssistantRepositories(db: DatabaseExecutor) {
  return (userId: string, organizationId: string) => {
    const open = (executor: DatabaseExecutor) =>
      createExternalAssistantRepository(executor, userId, organizationId);
    return {
      create: (input: CreateExternalAssistantValues) => commit(db, (tx) => open(tx).create(input)),
      requireKeyable: (id: string) => open(db).requireKeyable(id),
      bindKey: (id: string, created: CreatedExternalKey) =>
        commit(db, (tx) => open(tx).bindKey(id, created)),
      discardKey: (keyId: string) => open(db).discardKey(keyId),
    };
  };
}

export type ExternalAssistantRepositories = ReturnType<typeof externalAssistantRepositories>;
