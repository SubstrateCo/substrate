import { createFileRoute } from "@tanstack/react-router";

import { singularLabels } from "@/components/contacts/records/record-kinds";
import { MessagingWorkspace } from "@/components/messaging/workspace/messaging-workspace";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { loadQueryBeforeRealtime } from "@/queries/realtime/sync/query-loader";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/messages")({
  component: MessagesRoute,
  validateSearch: z.object({
    conversationId: z.uuid().optional(),
    messageId: z.uuid().optional(),
    messageView: z.literal("auto").optional(),
    turnId: z.uuid().optional(),
    sourceType: z.enum(Object.values(singularLabels)).optional(),
    sourceId: z.uuid().optional(),
    sheet: z.boolean().optional(),
  }),
  loader: ({ context }) => {
    void loadQueryBeforeRealtime(
      context.queryClient,
      conversationsQueryOptions(context.organizationId),
    ).catch(() => {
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
