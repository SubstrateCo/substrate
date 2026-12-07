import type { WorkLinks } from "@substrate/contracts/agent-work/presentation/links";

import { messageLink, recordLink, workLink, type RecordLink } from "@/lib/navigation/record-links";

/** The web's links for what agent work points at. */
export const workLinks = (organizationId: string): WorkLinks<RecordLink> => ({
  message: (conversationId, messageId) => messageLink(organizationId, conversationId, messageId),
  record: (record) => recordLink(organizationId, record),
  work: (projectId, taskId) => workLink(organizationId, projectId, taskId),
});
