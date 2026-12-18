import { deleteExpiredOAuthTokens } from "./core/authentication/oauth-retention";
import { deleteExpiredSessions } from "./core/authentication/session-retention";
import type { Database } from "./core/executor";
import { pruneOutbox } from "./core/outbox/outbox";
import { deleteOldRequests } from "./core/requests/retention";
import { deleteExpiredThreadFollows } from "./features/agent-work/subscriptions/automatic";
import { pendingProposalReceipt } from "./features/mcp/execution/tool-execution";
import { deleteEndedCallState } from "./features/meetings/retention";
import { deleteSettledAgentPushes } from "./features/notifications/push/agent-pushes";
import {
  deleteNotificationsOfDeletedEntities,
  deleteReadNotifications,
  deleteUnreadNotifications,
} from "./features/notifications/retention";

const day = 24 * 60 * 60_000;

export async function pruneRecords(
  db: Database,
  { batchSize = 500, maxBatches = 20, sessionBatchSize = 1_000, sessionMaxBatches = 10 } = {},
) {
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * day);
  async function drain(
    run: (limit: number) => Promise<number>,
    size = batchSize,
    batches = maxBatches,
  ) {
    let total = 0;
    for (let batch = 0; batch < batches; batch++) {
      const deleted = await run(size);
      total += deleted;
      if (deleted < size) break;
    }
    return total;
  }
  return {
    readNotifications: await drain((limit) => deleteReadNotifications(db, ago(90), limit)),
    unreadNotifications: await drain((limit) => deleteUnreadNotifications(db, ago(180), limit)),
    deletedTargetNotifications: await drain((limit) =>
      deleteNotificationsOfDeletedEntities(db, limit),
    ),
    requests: await drain((limit) => deleteOldRequests(db, ago(30), pendingProposalReceipt, limit)),
    automaticThreadFollows: await drain((limit) =>
      deleteExpiredThreadFollows(db, new Date(now), limit),
    ),
    endedCalls: await drain((limit) => deleteEndedCallState(db, ago(1), limit)),
    outbox: await pruneOutbox(db),
    settledAgentPushes: await deleteSettledAgentPushes(db),
    // A day past expiry, so no refresh at the expiry edge races the delete. Better Auth already
    // deletes expired verification rows whenever it looks one up.
    expiredSessions: await drain(
      (limit) => deleteExpiredSessions(db, ago(1), limit),
      sessionBatchSize,
      sessionMaxBatches,
    ),
    // A day past expiry, like sessions: a refresh at the expiry edge still finds its row.
    expiredOAuthTokens: await drain((limit) => deleteExpiredOAuthTokens(db, ago(1), limit)),
  };
}
