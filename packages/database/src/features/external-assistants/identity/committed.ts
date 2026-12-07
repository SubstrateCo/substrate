import type {
  CreateExternalAssistantValues,
  UpdateExternalAssistantValues,
} from "@substrate/contracts/external-assistants";

import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createExternalAssistantRepository, type CreatedExternalKey } from "./repository";

/** The owner's assistants in one workspace. Each write commits and returns its hints. */
export function externalAssistantRepositories(db: DatabaseExecutor) {
  return (userId: string, organizationId: string) => {
    const open = (executor: DatabaseExecutor) =>
      createExternalAssistantRepository(executor, userId, organizationId);
    return {
      list: () => open(db).list(),
      create: (input: CreateExternalAssistantValues) => commit(db, (tx) => open(tx).create(input)),
      update: (input: UpdateExternalAssistantValues) => commit(db, (tx) => open(tx).update(input)),
      remove: (id: string) => commit(db, (tx) => open(tx).remove(id)),
      requireKeyable: (id: string) => open(db).requireKeyable(id),
      bindKey: (id: string, created: CreatedExternalKey) =>
        commit(db, (tx) => open(tx).bindKey(id, created)),
      discardKey: (keyId: string) => open(db).discardKey(keyId),
    };
  };
}

export type ExternalAssistantRepositories = ReturnType<typeof externalAssistantRepositories>;
