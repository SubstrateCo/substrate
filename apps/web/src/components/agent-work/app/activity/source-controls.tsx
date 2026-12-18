import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { toastError } from "../../work-hooks";
import { SourceWarning, SourceWarnings } from "../../work-ui";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import {
  subscriptionSource,
  subscriptionTarget,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { agentLink } from "@/lib/navigation/record-links";
import { useRoutineActions, useSubscriptionActions } from "@/queries/agent-work/mutations";
import { routinesOptions, subscriptionsOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useAgentRunSettingsMutations } from "@/queries/agents/mutations";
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
  const now = useNow(true, 60_000);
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
  const row = routine
    ? routines.data?.find((item) => item.id === id)
    : watches.data?.find((item) => item.id === id);
  if (
    !row ||
    (routine ? routines.error : watches.error) ||
    ("scope" in row && subscriptionTarget(row).kind === "hidden")
  )
    return null;
  const active = "enabled" in row ? row.enabled : row.status === "active";
  const canToggle =
    "enabled" in row
      ? !needsApproval(row) && !routineEnded(row, now)
      : !row.expiresAt || Date.parse(row.expiresAt) > now;
  const feedback = {
    onError: toastError("Could not change this source."),
    onSuccess: () => toast.success(active ? "Source paused." : "Source resumed."),
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link
        {...agentLink(
          organizationId,
          agentId,
          routine
            ? { view: "routines", routineId: id }
            : { view: "subscriptions", subscriptionId: id },
        )}
        className="text-sm text-primary hover:underline"
      >
        View source
      </Link>
      {!active && canToggle && (
        <SourceWarnings agentId={agentId}>
          <SourceWarning source={"scope" in row ? subscriptionSource(row) : "schedule"} />
        </SourceWarnings>
      )}
      {canToggle && (
        <Button
          variant="outline"
          size="sm"
          disabled={schedule.update.isPending || watch.update.isPending}
          onClick={() =>
            routine
              ? schedule.update.mutate({ routineId: id, changes: { enabled: !active } }, feedback)
              : watch.update.mutate({ subscriptionId: id, changes: { paused: active } }, feedback)
          }
        >
          {active ? "Pause source" : "Resume source"}
        </Button>
      )}
    </div>
  );
}

function RunSettingButton({
  agentId,
  payload,
  label,
  success,
  failure,
}: {
  agentId: string;
  payload: Parameters<ReturnType<typeof useAgentRunSettingsMutations>["triggers"]["mutate"]>[0];
  label: string;
  success: string;
  failure: string;
}) {
  const { userId } = useWorkspaceScope();
  const { triggers } = useAgentRunSettingsMutations(userId, agentId);
  return (
    <div className="grid w-fit shrink-0">
      <Button
        variant="outline"
        size="sm"
        disabled={triggers.isPending}
        onClick={() =>
          triggers.mutate(payload, {
            onSuccess: () => toast.success(success),
            onError: toastError(failure),
          })
        }
      >
        {label}
      </Button>
    </div>
  );
}

export function DisableProactiveAssistance({ agentId }: { agentId: string }) {
  const { userId } = useWorkspaceScope();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  if (!catalog.data?.runSettings.find((row) => row.agentId === agentId)?.proactiveEnabled)
    return null;
  return (
    <RunSettingButton
      agentId={agentId}
      payload={{ agentId, proactiveEnabled: false }}
      label="Disable proactive assistance"
      success="Proactive assistance disabled."
      failure="Could not disable proactive assistance."
    />
  );
}

export function ResumeDevice({
  agentId,
  device,
}: {
  agentId: string;
  device: { id: string; name: string };
}) {
  return (
    <RunSettingButton
      agentId={agentId}
      payload={{ agentId, deviceId: device.id, backgroundPaused: false }}
      label={`Resume all agents on ${device.name}`}
      success="Background activity resumed."
      failure="Could not resume background activity."
    />
  );
}
