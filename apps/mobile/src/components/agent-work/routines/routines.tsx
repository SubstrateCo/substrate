import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import {
  groupRoutines,
  needsApproval,
  routineEnded,
  routineFilterOptions,
  routineGroupTitles,
  type RoutineFilter,
} from "@substrate/contracts/agent-work/presentation/routines/groups";
import {
  routineWriteDraft,
  type RoutineDraft,
} from "@substrate/contracts/agent-work/presentation/routines/routine-draft";
import { describeSchedule } from "@substrate/contracts/agent-work/presentation/routines/schedule";
import { formatDateTime, formatZonedDateTime } from "@substrate/contracts/format/date";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { PendingButton } from "../pending-button";
import { usePullRefresh } from "../pull-refresh";
import { Tag } from "../work-ui";
import { RoutineEditor } from "./routine-editor";
import { useRoutineControls } from "./use-routine-actions";
import { MotionRow } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { routinesOptions } from "@/features/agent-work/queries";
import { useNow } from "@/features/agent-work/use-now";
import { SearchBar } from "@/features/records/ui/layout";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { CalendarClock, Hand, Plus, Search } from "lucide-react-native";

export const blankRoutine = (): RoutineDraft => ({
  name: "",
  prompt: "",
  cron: "0 9 * * 1-5",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  enabled: true,
});

export const routineDraftOf = (routine: AgentRoutineView): RoutineDraft => ({
  name: routine.name,
  prompt: routine.prompt,
  cron: routine.cron,
  timezone: routine.timezone,
  enabled: routine.enabled,
  expiresAt: routine.expiresAt,
  maxRuns: routine.maxRuns,
});

function RoutineRow({
  routine,
  now,
  approvingId,
  togglingId,
  onOpen,
  onApprove,
  onEnabledChange,
}: {
  routine: AgentRoutineView;
  now: number;
  approvingId?: string;
  togglingId?: string;
  onOpen: () => void;
  onApprove: () => void;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const ended = routineEnded(routine, now);
  const pending = !ended && needsApproval(routine);
  const next =
    !ended && routine.enabled && routine.nextFireAt
      ? `Next run ${formatDateTime(routine.nextFireAt)}`
      : undefined;
  let control: ReactNode = null;
  if (pending)
    control = (
      <PendingButton
        size="sm"
        variant="outline"
        className="min-h-9"
        accessibilityLabel={`Approve ${routine.name}`}
        disabled={!!approvingId}
        pending={approvingId === routine.id}
        label="Approve"
        onPress={onApprove}
      />
    );
  else if (!ended)
    control = (
      <Switch
        accessibilityLabel={`Run ${routine.name} on schedule`}
        checked={routine.enabled}
        disabled={togglingId === routine.id}
        onCheckedChange={onEnabledChange}
      />
    );
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={routine.name}
      accessibilityHint="Opens the routine"
      onPress={onOpen}
      className="flex-row items-start gap-3 px-4 py-3 active:bg-row-hover"
    >
      <Icon
        as={pending ? Hand : CalendarClock}
        className={pending ? "mt-0.5 size-4 text-warning" : "mt-0.5 size-4 text-muted-foreground"}
      />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="shrink text-sm font-medium" numberOfLines={1}>
            {routine.name}
          </Text>
          {pending ? <Tag tone="warning" label="Needs your approval" /> : null}
          {ended ? <Tag label="Ended" /> : null}
        </View>
        <View className="flex-row flex-wrap gap-x-4 gap-y-0.5">
          <Text className="text-xs text-muted-foreground">{describeSchedule(routine.cron)}</Text>
          {next ? <Text className="text-xs text-muted-foreground">{next}</Text> : null}
          {routine.expiresAt ? (
            <Text className="text-xs text-muted-foreground">
              {ended ? "Deadline" : "Ends"}{" "}
              {formatZonedDateTime(routine.expiresAt, routine.timezone)}
            </Text>
          ) : null}
          {routine.maxRuns !== null ? (
            <Text className="text-xs text-muted-foreground">
              {routine.runsStarted} of {routine.maxRuns} runs started
            </Text>
          ) : null}
        </View>
        <Text className="text-xs text-muted-foreground" numberOfLines={2}>
          {routine.prompt}
        </Text>
      </View>
      {control}
    </Pressable>
  );
}

/** Opens the routine editor for a new routine or one of the agent's routines, and saves it. */
export function useRoutineEditor(agentId: string) {
  const { scope } = useAgentWorkEnv();
  const routines = useQuery(routinesOptions(scope, agentId));
  const { actions } = useRoutineControls();
  const [editingId, setEditingId] = useState<string>();
  const editing = routines.data?.find((routine) => routine.id === editingId);
  const close = () => {
    setEditingId(undefined);
    actions.create.reset();
    actions.update.reset();
  };
  const save = (draft: RoutineDraft) => {
    const feedback = captureToast();
    const fields = routineWriteDraft(draft);
    const done = (verb: string) => () => {
      feedback.success(`Routine ${verb}.`);
      close();
    };
    if (editing)
      actions.update.mutate(
        { routineId: editing.id, changes: fields },
        { onSuccess: done("saved") },
      );
    else
      actions.create.mutate(
        { agentId, destination: null, ...fields },
        { onSuccess: done("created") },
      );
  };
  const error = actions.create.error ?? actions.update.error;
  const editor = editingId ? (
    <RoutineEditor
      key={editingId}
      editing={editing?.name}
      initial={editing ? routineDraftOf(editing) : blankRoutine()}
      pending={actions.create.isPending || actions.update.isPending}
      error={error}
      onSave={save}
      onClose={close}
    />
  ) : null;
  return { open: setEditingId, editor };
}

/** Asks before deleting a routine, then deletes it. */
export function useRoutineDeletion(agentName: string, onDeleted?: () => void) {
  const { actions } = useRoutineControls();
  const [deleting, setDeleting] = useState<AgentRoutineView>();
  const confirm = deleting ? (
    <ConfirmSheet
      title={`Delete ${deleting.name}?`}
      description={`Its future runs stop (${describeSchedule(deleting.cron)}). Work it already did stays in ${agentName}'s work and your conversations. You can't undo this.`}
      confirmLabel="Delete routine"
      destructive
      pending={actions.remove.isPending}
      error={actions.remove.error}
      onCancel={() => {
        setDeleting(undefined);
        actions.remove.reset();
      }}
      onConfirm={() => {
        const feedback = captureToast();
        actions.remove.mutate(deleting.id, {
          onSuccess: () => {
            feedback.success(`${deleting.name} deleted.`);
            setDeleting(undefined);
            onDeleted?.();
          },
        });
      }}
    />
  ) : null;
  return { open: setDeleting, confirm };
}

/** An agent's routines: search, filter, groups by when they run, and a new routine. */
export function Routines({
  agentId,
  onOpen,
}: {
  agentId: string;
  onOpen: (routineId: string) => void;
}) {
  const { scope } = useAgentWorkEnv();
  const routines = useQuery(routinesOptions(scope, agentId));
  const controls = useRoutineControls();
  const editor = useRoutineEditor(agentId);
  const now = useNow(true, 60_000);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RoutineFilter>("all");
  const refresh = usePullRefresh(() => routines.refetch());
  const all = routines.data ?? [];
  const groups = groupRoutines(all, { now, query, filter });
  const newRoutine = (
    <Button size="sm" onPress={() => editor.open("new")}>
      <Icon as={Plus} className="size-4 text-primary-foreground" />
      <Text>New routine</Text>
    </Button>
  );
  let body: ReactNode;
  if (routines.isPending) body = <LoadingRows rows={3} label="Loading routines" />;
  else if (routines.error)
    body = (
      <ErrorState error={routines.error} noun="routines" onRetry={() => void routines.refetch()} />
    );
  else if (!all.length)
    body = <EmptyState icon={CalendarClock} title="No routines yet" action={newRoutine} />;
  else if (!groups.length) body = <EmptyState icon={Search} title="No routines match" />;
  else
    body = groups.map(({ group, routines: items }) => (
      <View key={group} accessibilityLabel={routineGroupTitles[group]} className="gap-1">
        <Text
          className="px-4 pt-3 text-xs font-medium text-muted-foreground"
          accessibilityRole="header"
        >
          {`${routineGroupTitles[group]} (${items.length})`}
        </Text>
        <View className="mx-4 overflow-hidden rounded-xl border border-border bg-card">
          {items.map((routine, index) => (
            <MotionRow key={routine.id}>
              {index ? <View className="ml-4 h-px bg-border" /> : null}
              <RoutineRow
                routine={routine}
                now={now}
                approvingId={controls.approvingId}
                togglingId={controls.togglingId}
                onOpen={() => onOpen(routine.id)}
                onApprove={() => controls.approve(routine)}
                onEnabledChange={(enabled) => controls.setEnabled(routine, enabled)}
              />
            </MotionRow>
          ))}
        </View>
      </View>
    ));
  return (
    <View className="flex-1">
      {all.length ? (
        <View className="gap-2 border-b border-border pb-2">
          <View className="flex-row items-center gap-2 pr-3">
            <View className="flex-1">
              <SearchBar
                value={query}
                onChange={setQuery}
                placeholder={`Search ${all.length} routines`}
              />
            </View>
            {newRoutine}
          </View>
          <View className="px-4">
            <SegmentedControl
              accessibilityLabel="Show routines"
              value={filter}
              options={routineFilterOptions}
              onValueChange={setFilter}
            />
          </View>
        </View>
      ) : null}
      <ScrollView
        refreshControl={refresh}
        contentContainerClassName="gap-4 pb-12 pt-1"
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
      {editor.editor}
    </View>
  );
}
