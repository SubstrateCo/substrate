import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";
import { isClosedTask } from "@substrate/contracts/tasks/task-list";

import { memo } from "react";
import { View } from "react-native";

import { DueDate, TaskAssigneeAvatar, TaskBlockedCue, TaskPriorityIcon } from "../cues/task-cues";
import { SwipeableRow } from "@/components/gestures/swipeable-row";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Text } from "@/components/ui/text";
import type { ProjectActor, ProjectTask } from "@/features/records/requests";
import { ListButton, TaskStatusIcon } from "@/features/records/ui/rows";
import { PickerSheet } from "@/features/records/ui/sheet";
import { cn } from "@/lib/utils";
import { Archive, CircleCheck, RotateCcw } from "lucide-react-native";

export type TaskRowCues = {
  assignee: ProjectActor | undefined;
  /** The parent's title, which board cards show under a subtask's title. */
  parentTitle: string | undefined;
  blocked: boolean;
};

/** Chooses a task's status in a sheet: the non-drag way to move a task on the list or board. */
export function TaskStatusSheet({
  task,
  onChange,
  onClose,
}: {
  task: { title: string; status: TaskStatus };
  onChange: (status: TaskStatus) => void;
  onClose: () => void;
}) {
  return (
    <PickerSheet
      title={`Change status of ${task.title}`}
      value={task.status}
      choices={taskStatusValues.map((value) => ({
        value,
        label: taskStatusLabels[value],
        icon: <TaskStatusIcon status={value} />,
      }))}
      onSelect={(status) => {
        if (status !== task.status) onChange(status);
      }}
      onClose={onClose}
    />
  );
}

/** The status button at a row's or card's start. It opens the status sheet. */
export function TaskStatusButton({
  task,
  onPress,
}: {
  task: { title: string; status: TaskStatus };
  onPress?: () => void;
}) {
  if (!onPress)
    return (
      <View className="size-6 items-center justify-center">
        <TaskStatusIcon status={task.status} />
      </View>
    );
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      accessibilityLabel={`Change status of ${task.title}: ${taskStatusLabels[task.status]}`}
      onPress={onPress}
    >
      <TaskStatusIcon status={task.status} />
    </Button>
  );
}

/**
 * One task row: status, title with its blocked cue, priority, due date and assignee, as the web
 * phone list shows it. Editors swipe right to complete or reopen it and left to archive it.
 */
export const TaskListRow = memo(function TaskListRow({
  task,
  assignee,
  blocked,
  onOpen,
  onStatusPress,
  onStatusChange,
  onArchive,
}: TaskRowCues & {
  task: ProjectTask;
  onOpen: (id: string) => void;
  onStatusPress?: (task: ProjectTask) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  onArchive?: (task: ProjectTask) => void;
}) {
  const closed = isClosedTask(task);
  const row = (
    <View className="min-h-11 flex-row items-center gap-1 bg-surface px-3">
      <TaskStatusButton task={task} onPress={onStatusPress && (() => onStatusPress(task))} />
      <ListButton
        accessibilityLabel={`${taskStatusLabels[task.status]}: ${task.title}`}
        onPress={() => onOpen(task.entityId)}
        className="min-h-11 flex-1 gap-2 px-1 py-1"
      >
        <View className="min-w-0 flex-1 items-start gap-1">
          <Text
            numberOfLines={2}
            className={cn("text-sm font-normal", closed && "text-muted-foreground")}
          >
            {task.title}
          </Text>
          {blocked ? <TaskBlockedCue /> : null}
        </View>
        <View className="size-5 items-center justify-center">
          <TaskPriorityIcon priority={task.priority} />
        </View>
        <View className="w-16 items-end">
          <DueDate value={task.dueDate} />
        </View>
      </ListButton>
      <View className="ml-2 w-6 items-center">
        <TaskAssigneeAvatar assignee={assignee} assigned={!!task.assigneeActorEntityId} />
      </View>
    </View>
  );
  if (!onStatusChange) return row;
  return (
    <SwipeableRow
      swipeRight={{
        label: closed ? "Reopen" : "Complete",
        icon: closed ? RotateCcw : CircleCheck,
        onCommit: () => {
          if (!closed) haptic("success");
          onStatusChange(task.entityId, closed ? "not_started" : "completed");
        },
      }}
      swipeLeft={
        onArchive ? { label: "Archive", icon: Archive, onCommit: () => onArchive(task) } : undefined
      }
    >
      {row}
    </SwipeableRow>
  );
});
