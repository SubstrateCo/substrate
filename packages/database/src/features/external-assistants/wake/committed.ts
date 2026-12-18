import type { WakeDeliveryStatus } from "@substrate/contracts/external-assistants";

import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createWakeChannelRepository } from "./channels";

/** The owner's webhooks in one workspace. Each write commits and returns its hints. */
export function wakeChannelRepositories(db: DatabaseExecutor) {
  return (userId: string, organizationId: string) => {
    const open = (executor: DatabaseExecutor) =>
      createWakeChannelRepository(executor, userId, organizationId);
    return {
      setWebhook: (id: string, webhook: { url: string; secretCiphertext: string }) =>
        commit(db, (tx) => open(tx).setWebhook(id, webhook)),
      removeWebhook: (id: string) => commit(db, (tx) => open(tx).removeWebhook(id)),
      webhookTarget: (id: string) => open(db).webhookTarget(id),
      recordTest: (channelId: string, status: WakeDeliveryStatus) =>
        commit(db, (tx) => open(tx).recordTest(channelId, status)),
    };
  };
}

export type WakeChannelRepositories = ReturnType<typeof wakeChannelRepositories>;
