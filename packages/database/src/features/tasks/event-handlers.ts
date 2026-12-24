import type { VariantChange } from "../../core/objects/events";
import type { RepositoryContext } from "../../core/repository-context";
import { recordActivity, type recordActivities } from "../activity/activity";
import type { ApplicationEventBus } from "../events";
import { notifyRecordUpdate, readAssignmentAlerts } from "../notifications/effects";
import { releaseDeletedRecords } from "../resources/deleted-records";
import type { TaskFields } from "./contracts";
import {
  completeThreadTasks,
  type prepareTaskThreadCompletion,
  settleCompletedTaskThread,
} from "./discussion-completion";
import type { TaskRow } from "./record";

export type TaskEvents = {
  "task.created": {
    context: RepositoryContext;
    after: Readonly<TaskRow>;
    variantChange?: VariantChange;
  };
  "task.updated": {
    context: RepositoryContext;
    before: Readonly<TaskRow>;
    after: Readonly<TaskRow>;
    changedFields: readonly (keyof TaskFields)[];
    activities: Awaited<ReturnType<typeof recordActivities>>;
    completion: Awaited<ReturnType<typeof prepareTaskThreadCompletion>>;
  };
  "task.deleted": { context: RepositoryContext; projectId: string; taskIds: string[] };
};

export function registerTaskListeners(bus: ApplicationEventBus) {
  bus.on("task.created", recordNewTask);
  bus.on("task.deleted", ({ context, taskIds }) => releaseDeletedRecords(context, taskIds));
  bus.on("task.updated", notifyTaskUpdate);
  bus.on("task.updated", async ({ context, before, after, completion }) => {
    if (before.status !== "completed" && after.status === "completed")
      await settleCompletedTaskThread(context, completion);
  });
  bus.on("thread.updated", async ({ context, before, after, pending }) => {
    if (!before.settled && after.settled) await completeThreadTasks(context, pending);
  });
}

async function recordNewTask({ context, after, variantChange }: TaskEvents["task.created"]) {
  await recordActivity(
    context,
    { entityId: after.entityId, action: "created", variantChange },
    { entityId: after.entityId, entityType: "task", accessEntityId: after.projectEntityId },
  );
}

async function notifyTaskUpdate({
  context,
  before,
  after,
  activities,
}: TaskEvents["task.updated"]) {
  const eventOf = (action: string) => activities.find((event) => event.action === action)!.id;
  const closed =
    after.status !== before.status && (after.status === "completed" || after.status === "canceled");
  const unassigned =
    before.assigneeActorEntityId !== after.assigneeActorEntityId
      ? before.assigneeActorEntityId
      : null;
  if (closed) await readAssignmentAlerts(context, after.entityId);
  else if (unassigned) await readAssignmentAlerts(context, after.entityId, unassigned);
  if (closed) await notifyRecordUpdate(context, after.entityId, eventOf("status_changed"));
  if (unassigned)
    await notifyRecordUpdate(context, after.entityId, eventOf("assignee_changed"), [unassigned]);
}
