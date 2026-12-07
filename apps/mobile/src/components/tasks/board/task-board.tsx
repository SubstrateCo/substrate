import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";
import { hiddenTaskInline } from "@substrate/contracts/tasks/task-list";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { DueDate, TaskAssigneeAvatar, TaskBlockedCue, TaskPriorityIcon } from "../cues/task-cues";
import { TaskStatusButton, type TaskRowCues } from "../list/task-list-row";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Heading } from "@/components/ui/heading";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { ProjectTask } from "@/features/records/requests";
import { TaskStatusIcon } from "@/features/records/ui/rows";
import { cn } from "@/lib/utils";
import { CornerDownRight, Plus } from "lucide-react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  scrollTo,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const gap = 12;
const edge = 48;

type BoardProps = {
  tasks: ProjectTask[];
  cues: (task: ProjectTask) => TaskRowCues;
  onOpenTask: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusPress?: (task: ProjectTask) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
};

type Drag = { task: ProjectTask; width: number };

/**
 * The task board on a phone: one status column per page, snapping as it scrolls. Editors hold a card
 * and drag it to another column, which pages along at the screen edge; the status button on each
 * card does the same without dragging.
 */
export function TaskBoard({
  tasks,
  cues,
  onOpenTask,
  onCreate,
  onStatusPress,
  onStatusChange,
}: BoardProps) {
  const { width } = useWindowDimensions();
  const column = Math.min(Math.round(width * 0.84), 340);
  const interval = column + gap;
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const offset = useScrollOffset(scroller);
  const board = useRef<View>(null);
  const origin = useSharedValue({ x: 0, y: 0 });
  const pointer = useSharedValue({ x: 0, y: 0, grabX: 0, grabY: 0 });
  const hovered = useSharedValue(-1);
  const pagedAt = useSharedValue(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The gesture calls back through refs, so a render during the drag does not rebuild it.
  const dragged = useRef<ProjectTask | null>(null);
  const changeStatus = useRef(onStatusChange);
  useEffect(() => {
    changeStatus.current = onStatusChange;
  }, [onStatusChange]);

  const columnAt = (x: number) => {
    "worklet";
    const index = Math.floor((x - origin.get().x + offset.get() - gap / 2) / interval);
    return Math.max(0, Math.min(taskStatusValues.length - 1, index));
  };

  const begin = useRef((task: ProjectTask, cardWidth: number) => {
    haptic("longPress");
    dragged.current = task;
    setDrag({ task, width: cardWidth });
  }).current;
  const drop = useRef((index: number) => {
    const target = taskStatusValues[index];
    const task = dragged.current;
    dragged.current = null;
    setDrag(null);
    if (!task || target === task.status) return;
    haptic("success");
    changeStatus.current?.(task.entityId, target);
  }).current;
  const cancel = useRef(() => {
    if (!dragged.current) return;
    dragged.current = null;
    setDrag(null);
  }).current;

  const dragGesture = useRef((task: ProjectTask, cardWidth: number, enabled: boolean) =>
    Gesture.Pan()
      .enabled(enabled)
      .activateAfterLongPress(300)
      .onStart((event) => {
        "worklet";
        pointer.set({
          x: event.absoluteX,
          y: event.absoluteY,
          grabX: event.x,
          grabY: event.y,
        });
        hovered.set(columnAt(event.absoluteX));
        scheduleOnRN(begin, task, cardWidth);
      })
      .onUpdate((event) => {
        "worklet";
        pointer.set({ ...pointer.get(), x: event.absoluteX, y: event.absoluteY });
        hovered.set(columnAt(event.absoluteX));
        // Page to the next column when the card is held at the screen edge.
        const now = Date.now();
        if (now - pagedAt.get() < 600) return;
        const left = origin.get().x;
        const page = Math.round(offset.get() / interval);
        if (event.absoluteX > left + width - edge && page < taskStatusValues.length - 1) {
          pagedAt.set(now);
          scrollTo(scroller, (page + 1) * interval, 0, true);
        } else if (event.absoluteX < left + edge && page > 0) {
          pagedAt.set(now);
          scrollTo(scroller, (page - 1) * interval, 0, true);
        }
      })
      .onEnd(() => {
        "worklet";
        scheduleOnRN(drop, hovered.get());
      })
      .onFinalize((_event, success) => {
        "worklet";
        hovered.set(-1);
        if (!success) scheduleOnRN(cancel);
      }),
  ).current;

  const lifted = useAnimatedStyle(() => {
    const { x, y, grabX, grabY } = pointer.get();
    return {
      position: "absolute",
      left: 0,
      top: 0,
      transform: [
        { translateX: x - origin.get().x - grabX },
        { translateY: y - origin.get().y - grabY },
        { rotate: "2deg" },
      ],
    };
  });

  return (
    <View
      ref={board}
      className="flex-1"
      onLayout={() => board.current?.measureInWindow((x, y) => origin.set({ x, y }))}
    >
      <Animated.ScrollView
        ref={scroller}
        horizontal
        scrollEnabled={!drag}
        showsHorizontalScrollIndicator={false}
        snapToInterval={interval}
        decelerationRate="fast"
        disableIntervalMomentum
        contentContainerStyle={{ padding: gap, gap }}
        accessibilityLabel="Task board"
      >
        {taskStatusValues.map((status, index) => (
          <BoardColumn
            key={status}
            index={index}
            status={status}
            width={column}
            hovered={hovered}
            dragging={drag?.task}
            tasks={tasks.filter((task) => task.status === status)}
            onCreate={onCreate}
            renderCard={(task) => (
              <MeasuredCard
                key={task.entityId}
                task={task}
                draggable={!!onStatusChange}
                gesture={dragGesture}
              >
                <BoardCard
                  task={task}
                  {...cues(task)}
                  hidden={drag?.task.entityId === task.entityId}
                  onOpen={() => onOpenTask(task.entityId)}
                  onStatusPress={onStatusPress && (() => onStatusPress(task))}
                />
              </MeasuredCard>
            )}
          />
        ))}
      </Animated.ScrollView>
      {drag ? (
        <Animated.View pointerEvents="none" style={[lifted, { width: drag.width }]}>
          <View className="rounded-lg shadow-lg" accessibilityElementsHidden>
            <BoardCard task={drag.task} {...cues(drag.task)} lifted />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** A card's drag handle. It knows the card's width so the lifted copy matches it. */
function MeasuredCard({
  task,
  draggable,
  gesture,
  children,
}: {
  task: ProjectTask;
  draggable: boolean;
  gesture: (task: ProjectTask, width: number, enabled: boolean) => ReturnType<typeof Gesture.Pan>;
  children: ReactNode;
}) {
  const [cardWidth, setCardWidth] = useState(0);
  // The gesture reads callbacks through refs and shared values, so it changes only with the card.
  const pan = useMemo(
    () => gesture(task, cardWidth, draggable),
    [gesture, task, cardWidth, draggable],
  );
  return (
    <GestureDetector gesture={pan}>
      <View onLayout={(event) => setCardWidth(event.nativeEvent.layout.width)}>{children}</View>
    </GestureDetector>
  );
}

function BoardColumn({
  index,
  status,
  width,
  hovered,
  dragging,
  tasks,
  onCreate,
  renderCard,
}: {
  index: number;
  status: TaskStatus;
  width: number;
  hovered: { get: () => number };
  dragging?: ProjectTask;
  tasks: ProjectTask[];
  onCreate?: (status?: TaskStatus) => void;
  renderCard: (task: ProjectTask) => ReactNode;
}) {
  const label = taskStatusLabels[status];
  const target = !!dragging && dragging.status !== status;
  const highlight = useAnimatedStyle(() => ({
    opacity: target && hovered.get() === index ? 1 : 0,
  }));
  return (
    <View
      accessibilityLabel={`${label}, ${tasks.length}`}
      style={{ width }}
      className="flex-1 overflow-hidden rounded-lg bg-inset"
    >
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, highlight]}>
        <View className="flex-1 rounded-lg border-2 border-ring/50 bg-row-highlight" />
      </Animated.View>
      <View className="h-6 flex-row items-center gap-2 px-3 mt-3">
        <TaskStatusIcon status={status} />
        <Heading numberOfLines={1} className="min-w-0 flex-1">
          {label}
        </Heading>
        <Text className="text-xs tabular-nums text-muted-foreground">{tasks.length}</Text>
        {onCreate ? (
          <Button
            variant="ghost"
            size="icon-xs"
            accessibilityLabel={`Add task to ${label}`}
            onPress={() => onCreate(status)}
          >
            <Icon as={Plus} />
          </Button>
        ) : null}
      </View>
      <ScrollView contentContainerClassName="gap-2 p-3" nestedScrollEnabled>
        {tasks.length ? (
          tasks.map(renderCard)
        ) : (
          <Text className="text-sm text-muted-foreground">No tasks</Text>
        )}
      </ScrollView>
    </View>
  );
}

function BoardCard({
  task,
  assignee,
  parentTitle,
  blocked,
  hidden = false,
  lifted = false,
  onOpen,
  onStatusPress,
}: TaskRowCues & {
  task: ProjectTask;
  hidden?: boolean;
  lifted?: boolean;
  onOpen?: () => void;
  onStatusPress?: () => void;
}) {
  const frame = cn(
    "gap-2 rounded-lg border border-border bg-surface p-3 shadow-sm",
    hidden && "opacity-40",
  );
  // The lifted copy is the web drag overlay: the title alone.
  if (lifted)
    return (
      <View className={frame}>
        <Text numberOfLines={1} className="text-sm font-medium">
          {task.title}
        </Text>
      </View>
    );
  return (
    <Pressable
      accessibilityLabel={`${taskStatusLabels[task.status]}: ${task.title}`}
      accessibilityHint={onStatusPress ? "Hold and drag to change its status" : undefined}
      onPress={onOpen}
      disabled={!onOpen}
      className={frame}
    >
      <View className="min-w-0 flex-row items-start gap-2">
        <TaskStatusButton task={task} onPress={onStatusPress} />
        <Text numberOfLines={1} className="min-w-0 flex-1 py-0.5 text-sm font-medium">
          {task.title}
        </Text>
      </View>
      {task.parentTaskEntityId ? (
        <View className="flex-row items-center gap-1">
          <Icon as={CornerDownRight} className="size-3 text-muted-foreground" />
          <Text numberOfLines={1} className="shrink text-xs text-muted-foreground">
            {parentTitle ?? hiddenTaskInline}
          </Text>
        </View>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <TaskPriorityIcon priority={task.priority} />
        {task.dueDate ? <DueDate value={task.dueDate} /> : null}
        {blocked ? <TaskBlockedCue /> : null}
        <View className="flex-1" />
        <TaskAssigneeAvatar assignee={assignee} assigned={!!task.assigneeActorEntityId} />
      </View>
    </Pressable>
  );
}
