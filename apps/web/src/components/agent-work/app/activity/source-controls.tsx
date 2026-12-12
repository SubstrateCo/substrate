import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentLink } from "@/lib/navigation/record-links";
import { useRoutineActions, useSubscriptionActions } from "@/queries/agent-work/mutations";
import { routinesOptions, subscriptionsOptions } from "@/queries/agent-work/server";
import { toast } from "sonner";

export function SourceControls({
  agentId,
  kind,
  id,
}: {
  agentId: string;
  kind: "routine" | "subscription";
  id: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const routine = kind === "routine";
  const routines = useQuery({
    ...routinesOptions(userId, organizationId, agentId),
    enabled: routine,
  });
  const watches = useQuery({
    ...subscriptionsOptions(userId, organizationId, agentId),
    enabled: !routine,
  });
  const schedule = useRoutineActions(userId, organizationId);
  const watch = useSubscriptionActions(userId, organizationId);
  const active = routine
    ? routines.data?.some((row) => row.id === id && row.enabled)
    : watches.data?.some((row) => row.id === id && row.status === "active");
  const feedback = {
    onError: (error: Error) =>
      toast.error(actionErrorMessage(error, "Could not pause this source.")),
    onSuccess: () => toast.success("Source paused."),
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link
        {...agentLink(organizationId, agentId, {
          settings: routine ? "routines" : "subscriptions",
        })}
        className="text-sm text-primary hover:underline"
      >
        {routine ? "View routines" : "View subscriptions"}
      </Link>
      {active && (
        <Button
          variant="outline"
          size="sm"
          disabled={schedule.update.isPending || watch.update.isPending}
          onClick={() => {
            if (routine)
              schedule.update.mutate({ routineId: id, changes: { enabled: false } }, feedback);
            else watch.update.mutate({ subscriptionId: id, changes: { paused: true } }, feedback);
          }}
        >
          Pause source
        </Button>
      )}
    </div>
  );
}
