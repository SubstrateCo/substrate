import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { Message } from "@/api/messaging/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDuration } from "@/lib/agent-work/time";
import { loadConversation } from "@/queries/messaging/options";
import { Video } from "lucide-react";

export function CallDuration({
  startedAt,
  endedAt,
}: {
  startedAt: string;
  endedAt: string | null;
}) {
  if (!endedAt) return null;
  return (
    <span className="text-muted-foreground tabular-nums">
      · Lasted {formatDuration(Date.parse(endedAt) - Date.parse(startedAt))}
    </span>
  );
}

export function CallMessage({
  message,
  replies,
}: {
  message: Message & { meeting: NonNullable<Message["meeting"]> };
  replies?: ReactNode;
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
      const conversation = await loadConversation(client, organizationId, message.conversationId);
      if (!conversation) throw new Error("This conversation is no longer available.");
      workspace?.openMeeting(organizationId, conversation, call.scopeThreadId, call.id);
    },
  });
  return (
    <section aria-label="Call">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
          <Video aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="font-medium">{call.endedAt ? "Call ended" : "Call in progress"}</span>
          <CallDuration startedAt={call.startedAt} endedAt={call.endedAt} />
          <span className="text-muted-foreground">
            · {call.participantCount} {call.participantCount === 1 ? "participant" : "participants"}
          </span>
        </p>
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
        {replies}
      </div>
      {join.error && (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(join.error, "Couldn’t join this call.")}
        </p>
      )}
    </section>
  );
}
