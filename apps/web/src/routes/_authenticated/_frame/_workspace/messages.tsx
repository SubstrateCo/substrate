import { crmRecordKinds } from "@substrate/contracts/crm/records";

import { createFileRoute } from "@tanstack/react-router";

import { MessagingWorkspace } from "@/components/messaging/workspace/messaging-workspace";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/messages")({
  component: MessagesRoute,
  validateSearch: z.object({
    conversationId: z.uuid().optional(),
    messageId: z.uuid().optional(),
    messageView: z.literal("auto").optional(),
    turnId: z.uuid().optional(),
    sourceType: z.enum(crmRecordKinds).optional(),
    sourceId: z.uuid().optional(),
    sheet: z.boolean().optional(),
  }),
  loader: async ({ context }) => {
    await context.queryClient.query(conversationsQueryOptions(context.organizationId)).catch(() => {
      // The workspace owns directory errors and retry; keep them out of the route error screen.
    });
  },
});
function MessagesRoute() {
  const { conversationId, messageId, messageView, turnId, sourceType, sourceId, sheet } =
    Route.useSearch();
  return (
    <MessagingWorkspace
      conversationId={conversationId}
      messageId={messageId}
      messageView={messageView}
      turnId={turnId}
      source={sourceType && sourceId ? { type: sourceType, entityId: sourceId } : undefined}
      sheet={sheet}
    />
  );
}
