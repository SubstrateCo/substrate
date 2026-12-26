import { commit, commitWrites } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createWakeChannelRepository } from "./channels";

/** The owner's webhooks in one workspace. Each write commits and returns its hints. */
export function wakeChannelRepositories(db: DatabaseExecutor) {
  return (userId: string, organizationId: string) => {
    const open = (executor: DatabaseExecutor) =>
      createWakeChannelRepository(executor, userId, organizationId);
    return commitWrites(open(db), ["webhookTarget"], (work) => commit(db, (tx) => work(open(tx))));
  };
}

export type WakeChannelRepositories = ReturnType<typeof wakeChannelRepositories>;
