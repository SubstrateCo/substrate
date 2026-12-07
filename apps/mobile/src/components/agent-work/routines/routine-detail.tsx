import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import {
  needsApproval,
  routineEnded,
} from "@substrate/contracts/agent-work/presentation/routines/groups";
import { describeSchedule } from "@substrate/contracts/agent-work/presentation/routines/schedule";
import { formatZonedDateTime } from "@substrate/contracts/format/date";

import { useQuery } from "@tanstack/react-query";

import { isValidElement, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { PendingButton } from "../pending-button";
import { Tag } from "../work-ui";
import { useRoutineDeletion, useRoutineEditor } from "./routines";
import { useRoutineControls } from "./use-routine-actions";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { routinesOptions } from "@/features/agent-work/queries";
import { useNow } from "@/features/agent-work/use-now";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import {
  CalendarClock,
  Check,
  Hand,
  Pencil,
  Trash2,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react-native";

type RoutineStatus = { label: string; tone: "success" | "warning" | "default"; icon: LucideIcon };

function nextRunLabel(routine: AgentRoutineView, pending: boolean) {
  if (pending) return "Waiting for approval";
  if (!routine.enabled) return "Paused";
  return routine.nextFireAt
    ? formatZonedDateTime(routine.nextFireAt, routine.timezone)
    : "Not scheduled";
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="min-h-11 flex-row items-center gap-4 px-4 py-2">
      <Text className="w-28 text-sm text-muted-foreground">{label}</Text>
      <View className="min-w-0 flex-1 items-start">
        {isValidElement(children) ? children : <Text className="text-sm">{children}</Text>}
      </View>
    </View>
  );
}

function Notice({
  icon,
  tone,
  children,
}: {
  icon: LucideIcon;
  tone?: "warning";
  children: string;
}) {
  return (
    <View
      className={
        tone === "warning"
          ? "flex-row items-start gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2"
          : "flex-row items-start gap-2 rounded-md border border-border px-3 py-2"
      }
    >
      <Icon
        as={icon}
        className={
          tone === "warning" ? "mt-0.5 size-4 text-warning" : "mt-0.5 size-4 text-muted-foreground"
        }
      />
      <Text className="flex-1 text-sm">{children}</Text>
    </View>
  );
}

/**
 * One routine: its status, instructions and schedule, with Approve when its current revision
 * waits for the owner. `revision` is the version an approval link named.
 */
export function RoutineDetail({
  agentId,
  agentName,
  routineId,
  revision,
  onDeleted,
}: {
  agentId: string;
  agentName: string;
  routineId: string;
  revision?: number;
  onDeleted: () => void;
}) {
  const { scope } = useAgentWorkEnv();
  const routines = useQuery(routinesOptions(scope, agentId));
  const controls = useRoutineControls();
  const editor = useRoutineEditor(agentId);
  const deletion = useRoutineDeletion(agentName, onDeleted);
  const now = useNow(true, 60_000);
  const routine = routines.data?.find((item) => item.id === routineId);
  if (routines.isPending) return <LoadingRows rows={4} label="Loading routine approval" />;
  if (routines.error && !routine)
    return (
      <ErrorState
        error={routines.error}
        noun="routine approval"
        onRetry={() => void routines.refetch()}
      />
    );
  if (!routine)
    return (
      <EmptyState
        icon={Unlink}
        title="Routine approval unavailable"
        description="This routine may have been deleted or you may no longer have access."
      />
    );
  const ended = routineEnded(routine, now);
  const revisionLabel = `Revision ${routine.revision}`;
  const pending = !ended && needsApproval(routine);
  let status: RoutineStatus = {
    label: "Approved",
    tone: "success",
    icon: Check,
  };
  if (pending) status = { label: "Needs your approval", tone: "warning", icon: Hand };
  if (ended) status = { label: "Ended", tone: "default", icon: CalendarClock };
  return (
    <>
      <ScrollView contentContainerClassName="gap-6 p-4 pb-12">
        <View className="gap-2">
          <Tag tone={status.tone} icon={status.icon} label={status.label} />
          <Text className="text-xl font-semibold" accessibilityRole="header">
            {routine.name}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {pending
              ? "Review what this routine will do and when it will run."
              : "Manage the instructions and schedule for this routine."}
          </Text>
          <View className="flex-row gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              accessibilityLabel={`Edit ${routine.name}`}
              onPress={() => editor.open(routine.id)}
            >
              <Icon as={Pencil} className="size-4 text-foreground" />
              <Text>Edit</Text>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              accessibilityLabel={`Delete ${routine.name}`}
              onPress={() => deletion.open(routine)}
            >
              <Icon as={Trash2} className="size-4 text-destructive" />
              <Text className="text-destructive">Delete</Text>
            </Button>
          </View>
        </View>
        {revision !== undefined && revision !== routine.revision ? (
          <Notice icon={TriangleAlert} tone="warning">
            This approval link is for an older version. Review the current routine below before
            approving.
          </Notice>
        ) : null}
        {!pending && !ended ? (
          <Notice icon={Check}>This routine version is already approved.</Notice>
        ) : null}
        <View className="gap-2">
          <Text className="text-xs font-medium text-muted-foreground" accessibilityRole="header">
            Instructions
          </Text>
          <Text className="text-sm leading-relaxed" selectable>
            {routine.prompt}
          </Text>
        </View>
        <View className="gap-2">
          <Text className="text-xs font-medium text-muted-foreground" accessibilityRole="header">
            Schedule
          </Text>
          <View className="overflow-hidden rounded-xl border border-border bg-card">
            <Property label="Frequency">{describeSchedule(routine.cron)}</Property>
            <Property label="Time zone">{routine.timezone}</Property>
            <Property label="Next run">{ended ? "Ended" : nextRunLabel(routine, pending)}</Property>
            <Property label="Ends">
              {routine.expiresAt
                ? formatZonedDateTime(routine.expiresAt, routine.timezone)
                : "No deadline"}
            </Property>
            <Property label="Runs">
              {routine.maxRuns !== null
                ? `${routine.runsStarted} of ${routine.maxRuns} started`
                : `${routine.runsStarted} started · No run limit`}
            </Property>
            <Property label="Version">{revisionLabel}</Property>
            {!pending && !ended ? (
              <Property label="Run on schedule">
                <Switch
                  accessibilityLabel={`Run ${routine.name} on schedule`}
                  checked={routine.enabled}
                  disabled={controls.togglingId === routine.id}
                  onCheckedChange={(enabled) => controls.setEnabled(routine, enabled)}
                />
              </Property>
            ) : null}
          </View>
        </View>
        {pending ? (
          <View className="gap-4">
            <Text className="text-sm text-muted-foreground">
              {routine.enabled
                ? "Approving allows this routine to run at its next scheduled time."
                : "Approving saves this version. The routine stays paused until you turn it on."}
            </Text>
            <PendingButton
              icon={Check}
              accessibilityLabel={`Approve ${routine.name}`}
              disabled={!!controls.approvingId}
              pending={controls.approvingId === routine.id}
              label="Approve routine"
              onPress={() => controls.approve(routine)}
            />
          </View>
        ) : null}
      </ScrollView>
      {editor.editor}
      {deletion.confirm}
    </>
  );
}
