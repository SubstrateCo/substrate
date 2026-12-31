import {
  conversationReadInput,
  threadFollowInput,
  threadFollowingInput,
  unreadInput,
} from "@substrate/contracts/messaging/input";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createReadRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/unread",
      ...ep.workspace("query", unreadInput, (s, input) =>
        s.repositories.messaging.unreadCounts(input.conversationId),
      ),
    )
    .post(
      "/read",
      ...ep.workspace("json", conversationReadInput, async (s, input) => {
        const { messaging } = s.repositories;
        const committed = await messaging.markRead(input.conversationId, input.messageId, {
          threadId: input.threadId,
          viewing: input.viewing,
          renewal: input.renewal,
        });
        const result = await ep.publish(committed);
        if (!result.moved) return result;
        const readChangeId = committed.outbox?.changes.find(
          (change) =>
            change.domain === "messaging" &&
            change.scope === "read" &&
            change.conversationId === input.conversationId,
        )?.id;
        const unread = (await messaging.unreadCounts(input.conversationId)).at(0) ?? null;
        return { ...result, unread, ...(readChangeId && { readChangeId }) };
      }),
    )
    .get(
      "/threads/following",
      ...ep.workspace("query", threadFollowingInput, (s, input) =>
        s.repositories.messaging.threadFollowing(input.conversationId, input.threadId),
      ),
    )
    .post(
      "/threads/follow",
      ...ep.workspaceWrite("json", threadFollowInput, (s, input) =>
        s.repositories.messaging.setThreadFollowing(
          input.conversationId,
          input.threadId,
          input.following,
        ),
      ),
    );
}
