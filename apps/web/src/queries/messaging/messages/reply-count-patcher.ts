import { hashKey, type QueryClient } from "@tanstack/react-query";

import { createBurstPatcher } from "../burst-patcher";
import { refreshReplyCount, replyCountUpdate, type MessageLocation } from "./new-messages";
import type { loadMessageSummary } from "@/api/messaging/requests";

export function createReplyCountPatcher({
  client,
  delayMs,
  load,
}: {
  client: QueryClient;
  delayMs: number;
  load?: typeof loadMessageSummary;
}) {
  return createBurstPatcher<MessageLocation>(
    delayMs,
    ({ organizationId, conversationId, threadId }) =>
      hashKey([organizationId, conversationId, threadId]),
    async (location, shouldApply) => {
      const update = replyCountUpdate(client, location);
      if (update !== "root") return update === "none";
      return refreshReplyCount(client, location, { load, shouldApply });
    },
  );
}
