import { createFileRoute } from "@tanstack/react-router";

import { MeetingWindow } from "@/components/meetings/window/meeting-window";
import { z } from "zod";

/** The meeting window. A workspace window opens it; it never shows the workspace frame. */
export const Route = createFileRoute("/_authenticated/_frame/_workspace/meeting")({
  component: MeetingRoute,
  validateSearch: z.object({
    conversationId: z.uuid(),
    threadId: z.uuid().optional(),
    callId: z.uuid().optional(),
    ringId: z.uuid().optional(),
    durationMinutes: z.preprocess(
      (value) => (value === undefined ? undefined : Number(value)),
      meetingDurationMinutes.optional(),
    ),
  }),
});

function MeetingRoute() {
  const { organizationId, userId } = Route.useRouteContext();
  const { conversationId, threadId, callId, durationMinutes, ringId } = Route.useSearch();
  return (
    <MeetingWindow
      key={`${organizationId}:${conversationId}:${threadId ?? ""}`}
      userId={userId}
      organizationId={organizationId}
      conversationId={conversationId}
      threadId={threadId}
      callId={callId}
      ringId={ringId}
      durationMinutes={durationMinutes}
    />
  );
}
import { meetingDurationMinutes } from "@substrate/contracts/meetings";
