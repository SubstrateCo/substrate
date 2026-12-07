import {
  liveTurnStatuses,
  type AgentRequestView,
  type AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import {
  turnLabel,
  turnTone,
  type WorkTone,
} from "@substrate/contracts/agent-work/presentation/status";

import { View } from "react-native";
import { ActivityIndicator } from "react-native";

import { useAgentWorkEnv } from "../env";
import { toneText } from "../work-ui";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useStop } from "@/features/agent-work/mutations";
import { useNow } from "@/features/agent-work/use-now";
import { errorText } from "@/features/records/format";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { useTheme } from "@/theme/provider";
import { Check, ChevronRight, CircleAlert, Square, X } from "lucide-react-native";

/** Stop for a live turn, and whether it is stopping. */
export function useStopTurn(scope: QueryScope, turn?: AgentWorkTurnView) {
  const stop = useStop(scope);
  const live = !!turn && liveTurnStatuses.includes(turn.status);
  return {
    onStop:
      live && turn.status !== "stopping"
        ? () => {
            const feedback = captureToast();
            haptic("destructive");
            stop.mutate(turn.id, {
              onError: (error) => feedback.error(errorText(error, "We couldn't stop this work.")),
            });
          }
        : undefined,
    stopping: stop.isPending || turn?.status === "stopping",
  };
}

/** The turn's label: "Working · 12s" ticks every second while the turn is live. */
export function useTurnLabel(turn: AgentWorkTurnView, openRequest?: AgentRequestView) {
  const now = useNow(liveTurnStatuses.includes(turn.status));
  return turnLabel(turn, now, openRequest);
}

function ToneIcon({ tone }: { tone: WorkTone }) {
  if (tone === "done") return <Icon as={Check} className="size-3.5 text-success" />;
  if (tone === "failed") return <Icon as={X} className="size-3.5 text-destructive" />;
  if (tone === "attention") return <Icon as={CircleAlert} className="size-3.5 text-warning" />;
  return null;
}

/**
 * A turn's status under its message: tap it to open the transcript. A live turn has Stop. A turn
 * that checked and had nothing to report shows nothing.
 */
export function TurnStatus({
  turn,
  openRequest,
  onTranscript,
}: {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
  onTranscript: (turnId: string) => void;
}) {
  if (turnTone(turn, openRequest) === "muted") return null;
  return <LiveTurnStatus turn={turn} openRequest={openRequest} onTranscript={onTranscript} />;
}

function LiveTurnStatus({
  turn,
  openRequest,
  onTranscript,
}: {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
  onTranscript: (turnId: string) => void;
}) {
  const { scope } = useAgentWorkEnv();
  const { colors } = useTheme();
  const { onStop, stopping } = useStopTurn(scope, turn);
  const tone = turnTone(turn, openRequest);
  const label = useTurnLabel(turn, openRequest);
  return (
    <View className="min-w-0 flex-1 flex-row items-center gap-1">
      <Pressable
        role="button"
        accessibilityLabel={`${label}. Open transcript`}
        pressScale={false}
        hitSlop={6}
        onPress={() => onTranscript(turn.id)}
        className="min-h-8 min-w-0 shrink flex-row items-center gap-1.5 rounded-md px-1 active:bg-muted"
      >
        <ToneIcon tone={tone} />
        <Text
          className={cn("text-xs text-muted-foreground", toneText[tone])}
          style={{ fontVariant: ["tabular-nums"] }}
          numberOfLines={1}
        >
          {label}
        </Text>
        <Icon as={ChevronRight} className="size-3 text-muted-foreground" />
      </Pressable>
      {onStop || stopping ? (
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-8"
          disabled={stopping}
          accessibilityLabel="Stop run"
          onPress={onStop}
        >
          {stopping ? (
            <ActivityIndicator size="small" color={colors.destructive} />
          ) : (
            <Icon as={Square} className="size-3.5 text-destructive" />
          )}
        </Button>
      ) : null}
    </View>
  );
}
