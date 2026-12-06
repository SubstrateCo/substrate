import type {
  conversationReadInput,
  threadFollowInput,
  threadFollowingInput,
} from "@substrate/contracts/messaging/read-state";

import type { createCommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createReadService(publish: ReturnType<typeof createCommittedPublisher>) {
  return {
    unread(scope: WorkspaceScope, conversationId?: string) {
      return serviceResult(() => scope.repositories.messaging.unreadCounts(conversationId));
    },
    markRead(scope: WorkspaceScope, input: z.output<typeof conversationReadInput>) {
      return serviceResult(async () => {
        const { messaging } = scope.repositories;
        const result = await publish(
          await messaging.markRead(input.conversationId, input.messageId, {
            threadId: input.threadId,
            viewing: input.viewing,
            renewal: input.renewal,
          }),
        );
        if (!result.moved) return result;
        // The conversation's unread row after the commit, so the reader needs no read of its own.
        const unread = (await messaging.unreadCounts(input.conversationId)).at(0) ?? null;
        return { ...result, unread };
      });
    },
    threadFollowing(scope: WorkspaceScope, input: z.output<typeof threadFollowingInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.threadFollowing(input.conversationId, input.threadId),
      );
    },
    followThread(scope: WorkspaceScope, input: z.output<typeof threadFollowInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.setThreadFollowing(
            input.conversationId,
            input.threadId,
            input.following,
          ),
        ),
      );
    },
  };
}
