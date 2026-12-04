import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { useStopTurn } from "../../turns/use-stop-turn";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { Square } from "lucide-react";

export function StopWorkButton({ turn }: { turn: AgentWorkTurnView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  if (!onStop && !stopping) return null;
  return (
    <Button variant="outline" size="sm" disabled={stopping} onClick={onStop}>
      <Square aria-hidden />
      {stopping ? "Stopping…" : "Stop"}
    </Button>
  );
}
