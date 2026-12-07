import { formatDuration } from "@substrate/contracts/agent-work/presentation/time";
import { sameMeetingScope } from "@substrate/contracts/meetings/scope";

import { View } from "react-native";

import { useActiveCall, useMeetingCalls } from "@/components/meetings/call-context";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { Message } from "@/features/messaging/types";
import { useWorkspace } from "@/features/workspace/context";
import { Video } from "lucide-react-native";

/**
 * A call's message: whether it runs or ended, and who took part. A running call can be joined
 * from here unless this call already runs on this phone, or another call does.
 */
export function CallMessage({
  meeting,
  conversationId,
}: {
  meeting: NonNullable<Message["meeting"]>;
  conversationId: string;
}) {
  const { organizationId } = useWorkspace();
  const calls = useMeetingCalls();
  const active = useActiveCall();
  const scope = { organizationId, conversationId, threadId: meeting.scopeThreadId };
  const selected = !!active && sameMeetingScope(active.scope, scope);
  const participants = `${meeting.participantCount} ${meeting.participantCount === 1 ? "participant" : "participants"}`;
  const duration = meeting.endedAt
    ? ` · ${formatDuration(Date.parse(meeting.endedAt) - Date.parse(meeting.startedAt))}`
    : "";
  return (
    <View
      accessibilityLabel="Call"
      className="flex-row flex-wrap items-center gap-x-4 gap-y-2 py-0.5"
    >
      <View className="min-w-0 flex-row items-start gap-2">
        <Icon as={Video} className="mt-0.5 size-4 text-muted-foreground" />
        <View className="min-w-0">
          <Text className="text-sm font-medium">
            {meeting.endedAt ? "Call ended" : "Call in progress"}
          </Text>
          <Text className="text-xs text-muted-foreground">{`${participants}${duration}`}</Text>
        </View>
      </View>
      {meeting.endedAt || selected ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={!!active}
          onPress={() => calls.openMeeting(scope, meeting.id)}
        >
          <Text>Join call</Text>
        </Button>
      )}
    </View>
  );
}
