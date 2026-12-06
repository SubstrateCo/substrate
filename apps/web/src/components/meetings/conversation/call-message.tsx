import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { Message } from "@/api/messaging/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDuration } from "@/lib/agent-work/time";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { Video } from "lucide-react";

export function CallMessage({
  message,
}: {
  message: Message & { meeting: NonNullable<Message["meeting"]> };
}) {
  const { organizationId } = useWorkspaceScope();
  const workspace = useMeetingWorkspace();
  const client = useQueryClient();
  const call = message.meeting;
  const selection = workspace?.selection;
  const selected =
    !!selection &&
    sameMeetingScope(selection, {
      organizationId,
      conversationId: message.conversationId,
      threadId: call.scopeThreadId,
    });
  const join = useMutation({
    mutationFn: async () => {
      const conversations = await client.query(
        conversationsQueryOptions(organizationId, message.conversationId),
      );
      const conversation = conversations.find((item) => item.id === message.conversationId);
      if (!conversation) throw new Error("This conversation is no longer available.");
      workspace?.openMeeting(organizationId, conversation, call.scopeThreadId, call.id);
    },
  });
  return (
    <section aria-label="Call">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-start gap-2">
          <Video aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {call.endedAt ? "Call ended" : "Call in progress"}
            </p>
            <p className="text-xs text-muted-foreground">
              {call.participantCount} {call.participantCount === 1 ? "participant" : "participants"}
              {call.endedAt && (
                <> · {formatDuration(Date.parse(call.endedAt) - Date.parse(call.startedAt))}</>
              )}
            </p>
          </div>
        </div>
        {/* The meeting window has no workspace meeting context: you are already in the call. */}
        {!call.endedAt && workspace && !selected && (
          <Button
            size="sm"
            variant="outline"
            disabled={!!selection || join.isPending}
            onClick={() => join.mutate()}
          >
            Join call
          </Button>
        )}
      </div>
      {join.error && (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(join.error, "Couldn’t join this call.")}
        </p>
      )}
    </section>
  );
}
