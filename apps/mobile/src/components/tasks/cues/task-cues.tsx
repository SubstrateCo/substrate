import { formatDueDate } from "@substrate/contracts/format/date";
import type { TaskPriority } from "@substrate/contracts/tasks";

import { View } from "react-native";

import { AgentFace } from "@/components/messaging/shared/agent-face";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { taskPriorityLabels } from "@/features/records/format";
import type { ProjectActor } from "@/features/records/requests";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/provider";
import { Ban, CircleAlert } from "lucide-react-native";
import Svg, { Rect } from "react-native-svg";

const levels = { none: 0, low: 1, medium: 2, high: 3 } as const;
const bars = [
  { x: 2.5, y: 9.5, height: 4 },
  { x: 7, y: 6.5, height: 7 },
  { x: 11.5, y: 3.5, height: 10 },
];

/** Signal bars for low to high, and a red alert for urgent, like the web priority icon. */
export function TaskPriorityIcon({ priority }: { priority: TaskPriority }) {
  const { colors } = useTheme();
  if (priority === "urgent")
    return (
      <Icon
        as={CircleAlert}
        className="size-4 text-destructive"
        accessibilityLabel={taskPriorityLabels.urgent}
      />
    );
  const level = levels[priority];
  return (
    <View accessibilityLabel={taskPriorityLabels[priority]} accessible>
      <Svg width={16} height={16} viewBox="0 0 16 16">
        {bars.map((bar, index) => (
          <Rect
            key={bar.x}
            {...bar}
            width={2}
            rx={0.75}
            fill={colors["muted-foreground"]}
            opacity={index < level ? 1 : 0.28}
          />
        ))}
      </Svg>
    </View>
  );
}

/** "Today", "Tomorrow" or "Nov 4"; overdue is red and announced. */
export function DueDate({ value, className }: { value: string | null; className?: string }) {
  const due = value ? formatDueDate(value) : undefined;
  if (!value || !due) return null;
  const overdue = due.state === "overdue";
  return (
    <Text
      numberOfLines={1}
      accessibilityLabel={overdue ? `Overdue, ${due.full}` : `Due ${due.full}`}
      className={cn(
        "text-xs tabular-nums text-muted-foreground",
        overdue && "font-medium text-destructive",
        className,
      )}
    >
      {due.label}
    </Text>
  );
}

/** The assignee's face, a former member's initials, or a dashed circle when no one is assigned. */
export function TaskAssigneeAvatar({
  assignee,
  assigned,
}: {
  assignee?: ProjectActor;
  assigned: boolean;
}) {
  if (assignee?.type === "agent")
    return <AgentFace name={assignee.name} code={assignee.avatar} size="sm" ambient="off" />;
  if (assignee) return <PersonAvatar name={assignee.name} image={assignee.image} size="sm" />;
  if (assigned) return <PersonAvatar name="Former member" size="sm" />;
  return (
    <View
      accessibilityLabel="Unassigned"
      className="size-6 rounded-full border border-dashed border-muted-foreground/50"
    />
  );
}

export function TaskBlockedCue() {
  return (
    <View className="flex-row items-center gap-1" accessibilityLabel="Blocked">
      <Icon as={Ban} className="size-3 text-destructive" />
      <Text className="text-xs font-medium text-destructive">Blocked</Text>
    </View>
  );
}
