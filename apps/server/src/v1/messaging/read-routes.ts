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
      ...ep.workspaceWrite("json", conversationReadInput, (s, input) =>
        s.repositories.messaging.markRead(input.conversationId, input.messageId, {
          threadId: input.threadId,
          viewing: input.viewing,
          renewal: input.renewal,
        }),
      ),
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
