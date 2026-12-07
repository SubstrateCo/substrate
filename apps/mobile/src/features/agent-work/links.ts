import type { WorkLinks } from "@substrate/contracts/agent-work/presentation/links";

import { recordTargetFor, type RecordTarget } from "@/lib/navigation";

/** Where a link in agent work goes on mobile: a conversation or message, or a record. */
export type WorkLink =
  | { kind: "conversation"; conversationId: string; messageId?: string }
  | { kind: "record"; target: RecordTarget };

export const workLinks: WorkLinks<WorkLink> = {
  message: (conversationId, messageId) => ({ kind: "conversation", conversationId, messageId }),
  record: ({ entityType, entityId, location }) => ({
    kind: "record",
    target: recordTargetFor(entityType, entityId, location),
  }),
  work: (projectId, taskId) => ({
    kind: "record",
    target: taskId ? { kind: "task", id: taskId, projectId } : { kind: "project", id: projectId },
  }),
};
