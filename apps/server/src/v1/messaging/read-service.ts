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
    unread(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.messaging.unreadCounts());
    },
    markRead(scope: WorkspaceScope, input: z.output<typeof conversationReadInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.markRead(input.conversationId, input.messageId, {
            threadId: input.threadId,
            viewing: input.viewing,
          }),
        ),
      );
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
