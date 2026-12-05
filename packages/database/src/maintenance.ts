import type { DatabaseExecutor } from "./core/executor";
import { deleteSettledAgentPushes } from "./features/notifications/push/agent-pushes";
import {
  deleteNotificationsOfDeletedEntities,
  deleteReadNotifications,
} from "./features/notifications/retention";

const day = 24 * 60 * 60_000;

export async function pruneRecords(
  db: DatabaseExecutor,
  { batchSize = 500, maxBatches = 20 } = {},
) {
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * day);
  async function drain(run: (limit: number) => Promise<number>) {
    let total = 0;
    for (let batch = 0; batch < maxBatches; batch++) {
      const deleted = await run(batchSize);
      total += deleted;
      if (deleted < batchSize) break;
    }
    return total;
  }
  return {
    readNotifications: await drain((limit) => deleteReadNotifications(db, ago(90), limit)),
    deletedTargetNotifications: await drain((limit) =>
      deleteNotificationsOfDeletedEntities(db, limit),
    ),
    settledAgentPushes: await deleteSettledAgentPushes(db),
  };
}
