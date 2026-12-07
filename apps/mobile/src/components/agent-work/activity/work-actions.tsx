import type { AgentWorkItemView, AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { useState } from "react";

import { useAgentWorkEnv } from "../env";
import { PendingButton } from "../pending-button";
import { useStopTurn } from "../turns/turn-status";
import { useAttentionAction } from "@/features/agent-work/mutations";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { Square, Trash2 } from "lucide-react-native";

export function StopWorkButton({ turn }: { turn: AgentWorkTurnView }) {
  const { scope } = useAgentWorkEnv();
  const { onStop, stopping } = useStopTurn(scope, turn);
  if (!onStop && !stopping) return null;
  return (
    <PendingButton
      variant="outline"
      size="sm"
      className="min-h-9"
      icon={Square}
      disabled={stopping}
      label={stopping ? "Stopping…" : "Stop"}
      onPress={onStop}
    />
  );
}

/** Removes a queued batch so the agent does not run it; sources stay. */
export function RemoveQueuedWork({
  items,
  onRemoved,
}: {
  items: readonly AgentWorkItemView[];
  onRemoved?: () => void;
}) {
  const { scope } = useAgentWorkEnv();
  const remove = useAttentionAction(scope);
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <PendingButton
        variant="ghost"
        size="sm"
        className="min-h-9"
        icon={Trash2}
        disabled={remove.isPending}
        label="Remove from queue"
        onPress={() => {
          remove.reset();
          setConfirming(true);
        }}
      />
      {confirming ? (
        <ConfirmSheet
          title="Remove this work from the queue?"
          description={`Removes ${items.length === 1 ? "this input" : `all ${items.length} inputs in this batch`} so the agent will not run it. Source messages and records are kept.`}
          confirmLabel="Remove from queue"
          destructive
          pending={remove.isPending}
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() =>
            // The refetched activity drops the batch first, so mutate's own callbacks may not run.
            void remove
              .mutateAsync({ kind: "discard", ids: items.map((item) => item.id) })
              .then(() => {
                setConfirming(false);
                onRemoved?.();
              })
              .catch(() => {})
          }
        />
      ) : null}
    </>
  );
}
