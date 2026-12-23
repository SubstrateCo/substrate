import { createEventBus } from "@substrate/events";

import type { RepositoryContext } from "../core/repository-context";
import { matchActivitySubscriptions, type RecordedActivity } from "./activity/subscription-events";
import type { TaskFields } from "./tasks/contracts";
import {
  completeThreadTasks,
  type prepareTaskThreadCompletion,
  settleCompletedTaskThread,
} from "./tasks/discussion-completion";
import type { TaskRow } from "./tasks/record";

/** Trusted backend listeners share the writer's transaction. A rejection aborts the write. */
export const applicationEvents = createEventBus<{
  "task.updated": {
    context: RepositoryContext;
    before: Readonly<TaskRow>;
    after: Readonly<TaskRow>;
    changedFields: readonly (keyof TaskFields)[];
    completion: Awaited<ReturnType<typeof prepareTaskThreadCompletion>>;
  };
  "thread.updated": {
    context: RepositoryContext;
    threadId: string;
    before: { readonly settled: boolean };
    after: { readonly settled: boolean };
    changedFields: readonly ["settled"];
    pending: { entityId: string }[];
  };
  "activity.recorded": RecordedActivity;
}>();

applicationEvents.on("task.updated", async ({ context, before, after, completion }) => {
  if (before.status !== "completed" && after.status === "completed")
    await settleCompletedTaskThread(context, completion);
});
applicationEvents.on("thread.updated", async ({ context, before, after, pending }) => {
  if (!before.settled && after.settled) await completeThreadTasks(context, pending);
});
applicationEvents.on("activity.recorded", matchActivitySubscriptions);
