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
        const result = await ep.publish(
          await messaging.markRead(input.conversationId, input.messageId, {
            threadId: input.threadId,
            viewing: input.viewing,
            renewal: input.renewal,
          }),
        );
        if (!result.moved) return result;
        const unread = (await messaging.unreadCounts(input.conversationId)).at(0) ?? null;
        return { ...result, unread };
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
